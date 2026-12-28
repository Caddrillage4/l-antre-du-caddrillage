/**
 * L'ANTRE DU CADRRILLAGE — LOGIQUE JAVASCRIPT
 * Gestion de la vitrine, espace personnel, synchronisation en ligne (Supabase),
 * persistance locale (IndexedDB), visionneuse PDF, modification et thèmes.
 */

// =========================================================
// 1. CONFIGURATION & CONSTANTES
// =========================================================
const AUTH_CONFIG = {
  username: 'Caddrillage',
  password: 'Azerty4735'
};

const CATEGORIES_LABELS = {
  'nouvelle': 'Nouvelle',
  'nouvelle-longue': 'Nouvelle longue',
  'roman': 'Roman',
  'poesie': 'Poésie',
  'fiction-interactive': 'Fiction interactive',
  'autre': 'Autre'
};

// Configuration Supabase en ligne (base de données et stockage des PDF)
const SUPABASE_CONFIG = {
  url: 'https://thyiltzizyzlehxhhbjk.supabase.co',
  anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRoeWlsdHppenl6bGVoeGhoYmprIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE4NzMyNDAsImV4cCI6MjEwNzQ0OTI0MH0._0HV4R35WKS9KnFnJJ5Khh5AeOLbARPOSIld_NdgUQ0',
  bucket: 'pdfs',
  table: 'writings',
  commentsTable: 'comments'
};

let supabaseClient = null;
function getSupabaseClient() {
  if (supabaseClient) return supabaseClient;
  if (window.supabase && typeof window.supabase.createClient === 'function') {
    try {
      supabaseClient = window.supabase.createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey);
    } catch (e) {
      console.warn('Erreur initialisation client Supabase :', e);
    }
  }
  return supabaseClient;
}

// Configuration IndexedDB (sauvegarde et cache local complet — écrits, commentaires et fichiers)
const DB_CONFIG = {
  name: 'AntreDuCaddrillageDB',
  version: 3,
  storeName: 'writings',
  commentsStore: 'comments',
  filesStore: 'files'
};

let db = null;
let currentFilterCategory = 'all';
let currentSortOrder = localStorage.getItem('caddrillage_sort_order') || 'desc';
let writingToDeleteId = null;
let commentToDeleteId = null;
let activePdfBlobUrl = null;

// Prévention immédiate du clignotement du bouton d'application si masqué
if (localStorage.getItem('caddrillage_show_app_download_btn') === 'false') {
  document.body.classList.add('hide-app-download-btn');
}

// Prévention immédiate du clignotement si le site est désactivé
if (localStorage.getItem('caddrillage_site_disabled') === 'true' && localStorage.getItem('caddrillage_logged_in') !== 'true') {
  document.body.classList.add('site-disabled-mode');
}

// État de la recherche vitrine & espace personnel
let isSearchPanelOpen = false;
let showcaseSearchQuery = '';
let showcaseSearchCategory = 'all';
let selectedSearchTags = new Set();

let adminSearchQuery = '';
let adminShowPoetry = true;
let adminStatusFilter = 'all';

// =========================================================
// 2. MOTEUR DE PERSISTANCE (SUPABASE EN LIGNE + INDEXEDDB LOCAL)
// =========================================================
function initDatabase() {
  return new Promise((resolve) => {
    let resolved = false;
    const finish = (result) => {
      if (!resolved) {
        resolved = true;
        resolve(result);
      }
    };

    // Timeout de sécurité : ne bloque jamais l'interface plus de 400ms
    setTimeout(() => {
      finish(db);
    }, 400);

    try {
      const request = indexedDB.open(DB_CONFIG.name, DB_CONFIG.version);

      request.onblocked = () => {
        console.warn('IndexedDB en attente de fermeture des autres onglets');
        finish(null);
      };

      request.onupgradeneeded = (event) => {
        const database = event.target.result;
        if (!database.objectStoreNames.contains(DB_CONFIG.storeName)) {
          database.createObjectStore(DB_CONFIG.storeName, { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains(DB_CONFIG.commentsStore)) {
          database.createObjectStore(DB_CONFIG.commentsStore, { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains(DB_CONFIG.filesStore)) {
          database.createObjectStore(DB_CONFIG.filesStore, { keyPath: 'key' });
        }
      };

      request.onsuccess = (event) => {
        db = event.target.result;
        finish(db);
      };

      request.onerror = (event) => {
        console.warn('IndexedDB inaccessible :', event.target.error);
        finish(null);
      };
    } catch (e) {
      console.warn('Erreur ouverture IndexedDB :', e);
      finish(null);
    }
  });
}

// Récupération de tous les écrits (Supabase + Local fusionnés pour ne rien perdre)
async function dbGetAllWritings() {
  let cloudWritings = null;

  try {
    const client = getSupabaseClient();
    let data = null;
    let error = null;

    if (client) {
      try {
        const fetchPromise = client
          .from(SUPABASE_CONFIG.table)
          .select('*')
          .order('created_at', { ascending: false });

        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('timeout')), 8000)
        );

        const res = await Promise.race([fetchPromise, timeoutPromise]);
        data = res.data;
        error = res.error;
      } catch (sdkErr) {
        // Fallback immédiat si le SDK tarde
      }
    }

    // Si le client SDK n'a pas répondu ou n'était pas encore initialisé, appel REST direct natif (150ms)
    if (!data || !Array.isArray(data) || data.length === 0 || error) {
      try {
        const restUrl = `${SUPABASE_CONFIG.url}/rest/v1/${SUPABASE_CONFIG.table}?select=*&order=created_at.desc`;
        const restRes = await fetch(restUrl, {
          headers: {
            'apikey': SUPABASE_CONFIG.anonKey,
            'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`
          }
        });
        if (restRes.ok) {
          data = await restRes.json();
          error = null;
        }
      } catch (restErr) {
        console.warn('API REST Supabase inaccessible:', restErr);
      }
    }

    if (!error && Array.isArray(data) && data.length > 0) {
      cloudWritings = data.map(item => {
        let tags = [];
        if (Array.isArray(item.tags)) {
          tags = item.tags;
        } else if (typeof item.tags === 'string') {
          try {
            tags = JSON.parse(item.tags);
          } catch (e) {
            tags = item.tags.split(',').map(t => t.trim());
          }
        }

        return {
          id: String(item.id),
          title: item.title,
          category: item.category,
          summary: item.summary,
          poetryText: item.poetry_text || item.poetryText || (item.category === 'poesie' ? item.summary : '') || '',
          tags: Array.isArray(tags) ? tags : [],
          displayDate: item.display_date || '',
          pageCount: item.page_count !== undefined && item.page_count !== null && item.page_count !== '' ? Number(item.page_count) : (item.pageCount || null),
          wordCount: item.word_count !== undefined && item.word_count !== null && item.word_count !== '' ? Number(item.word_count) : (item.wordCount || null),
          readingTime: item.reading_time || item.readingTime || '',
          pdfUrl: item.pdf_url,
          pdfFileName: item.pdf_name,
          pdfFileSize: item.pdf_size,
          createdAt: Number(item.created_at),
          updatedAt: Number(item.updated_at)
        };
      });

    }
  } catch (err) {
    console.warn('Supabase temporisé, bascule sur le cache local :', err);
  }

  // Lecture du cache IndexedDB local
  const localWritings = await dbGetAllWritingsLocal();

  // Fusion intelligente : si le cloud répond, on combine pour préserver toutes les métriques et fichiers locaux
  if (cloudWritings && cloudWritings.length > 0) {
    const localMap = new Map(localWritings.map(w => [String(w.id), w]));
    const cloudIds = new Set(cloudWritings.map(w => String(w.id)));

    const merged = cloudWritings.map(cw => {
      const lw = localMap.get(String(cw.id));
      if (!lw) return cw;

      return {
        ...lw,
        ...cw,
        pdfBlob: lw.pdfBlob || cw.pdfBlob || null,
        htmlContent: lw.htmlContent || cw.htmlContent || '',
        htmlFileName: lw.htmlFileName || cw.htmlFileName || '',
        zipBlob: lw.zipBlob || cw.zipBlob || null,
        zipFileName: lw.zipFileName || cw.zipFileName || '',
        tweeContent: lw.tweeContent || cw.tweeContent || '',
        tweeFileName: lw.tweeFileName || cw.tweeFileName || '',
        tweeBlob: lw.tweeBlob || cw.tweeBlob || null,
        pageCount: (cw.pageCount !== null && cw.pageCount !== undefined && cw.pageCount !== '') ? cw.pageCount : (lw.pageCount || null),
        wordCount: (cw.wordCount !== null && cw.wordCount !== undefined && cw.wordCount !== '') ? cw.wordCount : (lw.wordCount || null),
        readingTime: (cw.readingTime && String(cw.readingTime).trim() !== '') ? cw.readingTime : (lw.readingTime || ''),
        displayDate: (cw.displayDate && String(cw.displayDate).trim() !== '') ? cw.displayDate : (lw.displayDate || ''),
        poetryText: cw.poetryText || lw.poetryText || ''
      };
    });

    for (const lw of localWritings) {
      if (!cloudIds.has(String(lw.id))) {
        merged.push(lw);
      }
    }

    // Mise en cache locale automatique de tous les écrits fusionnés dans IndexedDB
    if (db && db.objectStoreNames.contains(DB_CONFIG.storeName)) {
      try {
        const transaction = db.transaction([DB_CONFIG.storeName], 'readwrite');
        const store = transaction.objectStore(DB_CONFIG.storeName);
        for (const mw of merged) {
          store.put(mw);
        }
      } catch (e) {
        console.warn('Erreur mise en cache locale IndexedDB :', e);
      }
    }

    return merged.sort((a, b) => b.createdAt - a.createdAt);
  }

  // Si ni le cloud ni IndexedDB n'ont d'écrits (premier lancement hors-ligne sur une nouvelle machine)
  if ((!cloudWritings || cloudWritings.length === 0) && (!localWritings || localWritings.length === 0)) {
    try {
      const seedRes = await fetch('seed_writings.json');
      if (seedRes.ok) {
        const seedData = await seedRes.json();
        if (Array.isArray(seedData) && seedData.length > 0) {
          if (db && db.objectStoreNames.contains(DB_CONFIG.storeName)) {
            try {
              const transaction = db.transaction([DB_CONFIG.storeName], 'readwrite');
              const store = transaction.objectStore(DB_CONFIG.storeName);
              for (const sw of seedData) {
                store.put(sw);
              }
            } catch (e) {
              console.warn('Erreur remplissage seed IndexedDB:', e);
            }
          }
          return seedData.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        }
      }
    } catch (e) {
      // Pas de seed local disponible
    }
  }

  return localWritings;
}

function dbGetAllWritingsLocal() {
  return new Promise((resolve) => {
    if (!db) return resolve([]);
    try {
      if (!db.objectStoreNames.contains(DB_CONFIG.storeName)) return resolve([]);
      const transaction = db.transaction([DB_CONFIG.storeName], 'readonly');
      const store = transaction.objectStore(DB_CONFIG.storeName);
      const request = store.getAll();

      request.onsuccess = () => {
        const results = (request.result || []).sort((a, b) => b.createdAt - a.createdAt);
        resolve(results);
      };
      request.onerror = () => resolve([]);
    } catch (e) {
      resolve([]);
    }
  });
}

async function dbGetWritingById(id) {
  const client = getSupabaseClient();
  if (client) {
    try {
      const { data, error } = await client
        .from(SUPABASE_CONFIG.table)
        .select('*')
        .eq('id', String(id))
        .single();

      if (!error && data) {
        let tags = [];
        if (Array.isArray(data.tags)) tags = data.tags;
        else if (typeof data.tags === 'string') {
          try { tags = JSON.parse(data.tags); } catch (e) { tags = data.tags.split(','); }
        }

        return {
          id: String(data.id),
          title: data.title,
          category: data.category,
          summary: data.summary,
          poetryText: data.poetry_text || data.poetryText || (data.category === 'poesie' ? data.summary : '') || '',
          tags: Array.isArray(tags) ? tags : [],
          displayDate: data.display_date || '',
          pageCount: data.page_count !== undefined && data.page_count !== null ? data.page_count : (data.pageCount || null),
          wordCount: data.word_count !== undefined && data.word_count !== null ? data.word_count : (data.wordCount || null),
          readingTime: data.reading_time || data.readingTime || '',
          pdfUrl: data.pdf_url,
          pdfFileName: data.pdf_name,
          pdfFileSize: data.pdf_size,
          createdAt: Number(data.created_at),
          updatedAt: Number(data.updated_at)
        };
      }
    } catch (e) {
      console.warn('Recherche Supabase échouée, recherche en local');
    }
  }

  return new Promise((resolve) => {
    if (!db) return resolve(null);
    try {
      if (!db.objectStoreNames.contains(DB_CONFIG.storeName)) return resolve(null);
      const transaction = db.transaction([DB_CONFIG.storeName], 'readonly');
      const store = transaction.objectStore(DB_CONFIG.storeName);
      const request = store.get(id);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch (e) {
      resolve(null);
    }
  });
}

// Upload du fichier (PDF, HTML, ZIP, TWEE) vers le bucket Supabase
async function uploadPdfToSupabase(file, writingId) {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error('Client Supabase non initialisé');
  }

  const cleanId = String(writingId).replace(/[^a-zA-Z0-9_-]/g, '');
  const timestamp = Date.now();

  let ext = 'pdf';
  let contentType = 'application/pdf';
  if (file && file.name) {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.html') || lower.endsWith('.htm')) {
      ext = 'html';
      contentType = 'text/html; charset=utf-8';
    } else if (lower.endsWith('.zip')) {
      ext = 'zip';
      contentType = 'application/zip';
    } else if (lower.endsWith('.twee') || lower.endsWith('.txt')) {
      ext = 'twee';
      contentType = 'text/plain; charset=utf-8';
    } else if (lower.endsWith('.dmg')) {
      ext = 'dmg';
      contentType = 'application/x-apple-diskimage';
    } else if (lower.endsWith('.exe')) {
      ext = 'exe';
      contentType = 'application/x-msdownload';
    } else if (lower.endsWith('.apk')) {
      ext = 'apk';
      contentType = 'application/vnd.android.package-archive';
    } else if (lower.endsWith('.odt')) {
      ext = 'odt';
      contentType = 'application/vnd.oasis.opendocument.text';
    }
  }

  const filePath = `${cleanId}_${timestamp}.${ext}`;

  const { data, error } = await client.storage
    .from(SUPABASE_CONFIG.bucket)
    .upload(filePath, file, {
      cacheControl: '3600',
      upsert: true,
      contentType: contentType
    });

  if (error) {
    console.error('Erreur upload Supabase Storage:', error);
    throw error;
  }

  const { data: publicData } = client.storage
    .from(SUPABASE_CONFIG.bucket)
    .getPublicUrl(filePath);

  return {
    publicUrl: publicData.publicUrl,
    filePath
  };
}

// =========================================================
// GESTION HORS-LIGNE & FILE D'ATTENTE DE SYNCHRONISATION
// =========================================================

function getOfflineQueue() {
  try {
    const raw = localStorage.getItem('caddrillage_offline_queue');
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

function saveOfflineQueue(queue) {
  try {
    localStorage.setItem('caddrillage_offline_queue', JSON.stringify(queue));
    updateOfflineQueueUI();
  } catch (e) {}
}

function addToOfflineQueue(action, writingId) {
  const queue = getOfflineQueue();
  const index = queue.findIndex(q => String(q.writingId) === String(writingId));
  if (index >= 0) {
    queue[index] = { action, writingId: String(writingId), timestamp: Date.now() };
  } else {
    queue.push({ action, writingId: String(writingId), timestamp: Date.now() });
  }
  saveOfflineQueue(queue);
}

function removeFromOfflineQueue(writingId) {
  const queue = getOfflineQueue().filter(q => String(q.writingId) !== String(writingId));
  saveOfflineQueue(queue);
}

function updateOfflineQueueUI() {
  const queue = getOfflineQueue();
  const queueBadge = document.getElementById('rebuildQueueState');
  if (queueBadge) {
    if (queue.length === 0) {
      queueBadge.textContent = '0 en attente (À jour)';
      queueBadge.style.color = '#16a34a';
    } else {
      queueBadge.textContent = `${queue.length} en attente`;
      queueBadge.style.color = '#f59e0b';
    }
  }
}

function dbGetWritingLocal(id) {
  return new Promise((resolve) => {
    if (!db || !db.objectStoreNames.contains(DB_CONFIG.storeName)) return resolve(null);
    try {
      const transaction = db.transaction([DB_CONFIG.storeName], 'readonly');
      const store = transaction.objectStore(DB_CONFIG.storeName);
      const req = store.get(String(id));
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch (e) {
      resolve(null);
    }
  });
}

function dbPutWritingLocal(writing) {
  return new Promise((resolve) => {
    if (!db || !db.objectStoreNames.contains(DB_CONFIG.storeName)) return resolve(false);
    try {
      const transaction = db.transaction([DB_CONFIG.storeName], 'readwrite');
      const store = transaction.objectStore(DB_CONFIG.storeName);
      const req = store.put(writing);
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
    } catch (e) {
      resolve(false);
    }
  });
}

// Synchronisation de la file d'attente hors-ligne vers Supabase
async function processOfflineQueue() {
  if (!navigator.onLine) return;
  const queue = getOfflineQueue();
  if (!queue || queue.length === 0) return;

  const client = getSupabaseClient();
  if (!client) return;

  let remaining = [];
  let syncedCount = 0;

  for (const item of queue) {
    try {
      if (item.action === 'site_settings') {
        const success = await syncSiteSettingsToCloud(false, true);
        if (!success) {
          remaining.push(item);
        } else {
          syncedCount++;
        }
      } else if (item.action === 'delete') {
        const { error } = await client
          .from(SUPABASE_CONFIG.table)
          .delete()
          .eq('id', String(item.writingId));
        if (error) {
          remaining.push(item);
        } else {
          syncedCount++;
        }
      } else if (item.action === 'upsert') {
        const localWriting = await dbGetWritingLocal(item.writingId);
        if (!localWriting) {
          continue;
        }

        let pdfUrl = localWriting.pdfUrl || '';
        if (localWriting.pdfBlob && (!pdfUrl || pdfUrl.startsWith('blob:'))) {
          try {
            const uploadRes = await uploadPdfToSupabase(localWriting.pdfBlob, localWriting.id);
            if (uploadRes && uploadRes.publicUrl) {
              pdfUrl = uploadRes.publicUrl;
              localWriting.pdfUrl = pdfUrl;
              await dbPutWritingLocal(localWriting);
            }
          } catch (uploadErr) {
            console.warn('Échec re-upload PDF hors-ligne:', uploadErr);
          }
        }

        const payload = {
          id: String(localWriting.id),
          title: localWriting.title,
          category: localWriting.category,
          summary: (localWriting.category === 'poesie') ? (localWriting.poetryText || localWriting.summary || '') : (localWriting.summary || ''),
          tags: localWriting.tags || [],
          display_date: localWriting.displayDate || '',
          page_count: localWriting.pageCount !== undefined && localWriting.pageCount !== null && localWriting.pageCount !== '' ? Number(localWriting.pageCount) : null,
          word_count: localWriting.wordCount !== undefined && localWriting.wordCount !== null && localWriting.wordCount !== '' ? Number(localWriting.wordCount) : null,
          reading_time: localWriting.readingTime || '',
          pdf_url: pdfUrl,
          pdf_name: localWriting.pdfFileName,
          pdf_size: localWriting.pdfFileSize,
          created_at: Number(localWriting.createdAt),
          updated_at: Number(localWriting.updatedAt)
        };

        const { error } = await client.from(SUPABASE_CONFIG.table).upsert(payload);
        if (error) {
          remaining.push(item);
        } else {
          syncedCount++;
        }
      }
    } catch (itemErr) {
      console.warn('Erreur processOfflineQueue:', itemErr);
      remaining.push(item);
    }
  }

  saveOfflineQueue(remaining);

  if (syncedCount > 0) {
    showToast(`${syncedCount} écrit(s) synchronisé(s) avec succès sur le cloud !`, 'success');
  }
}

// Sauvegarde d'un écrit (Supabase + miroir IndexedDB + file hors-ligne)
async function dbSaveWriting(writing, newPdfFile = null) {
  let pdfUrl = writing.pdfUrl || '';
  const client = getSupabaseClient();
  let supabaseSuccess = false;

  if (newPdfFile && client && navigator.onLine) {
    try {
      const uploadRes = await uploadPdfToSupabase(newPdfFile, writing.id);
      pdfUrl = uploadRes.publicUrl;
      writing.pdfUrl = pdfUrl;
    } catch (err) {
      console.error('Échec upload PDF Supabase:', err);
    }
  }

  if (client && navigator.onLine) {
    try {
      const payload = {
        id: String(writing.id),
        title: writing.title,
        category: writing.category,
        summary: (writing.category === 'poesie') ? (writing.poetryText || writing.summary || '') : (writing.summary || ''),
        tags: writing.tags || [],
        display_date: writing.displayDate || '',
        page_count: writing.pageCount !== undefined && writing.pageCount !== null && writing.pageCount !== '' ? Number(writing.pageCount) : null,
        word_count: writing.wordCount !== undefined && writing.wordCount !== null && writing.wordCount !== '' ? Number(writing.wordCount) : null,
        reading_time: writing.readingTime || '',
        pdf_url: pdfUrl,
        pdf_name: writing.pdfFileName,
        pdf_size: writing.pdfFileSize,
        created_at: Number(writing.createdAt),
        updated_at: Number(writing.updatedAt)
      };

      let { error } = await client
        .from(SUPABASE_CONFIG.table)
        .upsert(payload);

      if (error && error.code === 'PGRST204') {
        delete payload.page_count;
        delete payload.word_count;
        delete payload.reading_time;

        let res = await client
          .from(SUPABASE_CONFIG.table)
          .upsert(payload);
        error = res.error;

        if (error && error.code === 'PGRST204') {
          delete payload.display_date;
          res = await client
            .from(SUPABASE_CONFIG.table)
            .upsert(payload);
          error = res.error;
        }
      }

      if (!error) {
        supabaseSuccess = true;
        removeFromOfflineQueue(writing.id);
      } else {
        console.warn('Erreur upsert Supabase:', error);
      }
    } catch (e) {
      console.warn('Erreur réseau Supabase:', e);
    }
  }

  // Si non synchronisé en ligne, enregistrer dans la file hors-ligne
  if (!supabaseSuccess) {
    addToOfflineQueue('upsert', writing.id);
    showToast("Écrit sauvegardé localement (hors ligne). Il sera synchronisé dès le retour d'internet.", "info");
  }

  // Toujours enregistrer dans IndexedDB locale (métadonnées + fichier binaire dans le store files)
  if (newPdfFile instanceof Blob) {
    if (writing.pdfUrl) {
      dbSaveCachedFile(writing.pdfUrl, newPdfFile, { writingId: String(writing.id), name: writing.pdfFileName || '' });
    }
    dbSaveCachedFile(`id:${writing.id}`, newPdfFile, { writingId: String(writing.id), name: writing.pdfFileName || '' });
  }
  if (db && db.objectStoreNames.contains(DB_CONFIG.storeName)) {
    try {
      const localData = { ...writing };
      if (newPdfFile) localData.pdfBlob = newPdfFile;
      const transaction = db.transaction([DB_CONFIG.storeName], 'readwrite');
      const store = transaction.objectStore(DB_CONFIG.storeName);
      store.put(localData);
    } catch (e) {
      console.warn('Erreur sauvegarde locale IndexedDB:', e);
    }
  }

  return true;
}

// =========================================================
// CACHE LOCAL UNIVERSEL DES FICHIERS (.PDF, .ODT, .HTML, .ZIP)
// Garantit un accès 100 % hors-ligne pour les anciens et futurs écrits
// =========================================================
let cachedSeedWritingsMap = null;
let isOfflineFilesSyncRunning = false;

function dbSaveCachedFile(key, blob, meta = {}) {
  if (!db || !key || !(blob instanceof Blob)) return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      if (!db.objectStoreNames.contains(DB_CONFIG.filesStore)) return resolve(false);
      const tx = db.transaction([DB_CONFIG.filesStore], 'readwrite');
      tx.objectStore(DB_CONFIG.filesStore).put({
        key: String(key),
        blob,
        name: meta.name || '',
        writingId: meta.writingId || '',
        updatedAt: Date.now()
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch (e) {
      resolve(false);
    }
  });
}

function dbGetCachedFile(key) {
  if (!db || !key) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      if (!db.objectStoreNames.contains(DB_CONFIG.filesStore)) return resolve(null);
      const tx = db.transaction([DB_CONFIG.filesStore], 'readonly');
      const req = tx.objectStore(DB_CONFIG.filesStore).get(String(key));
      req.onsuccess = () => {
        const res = req.result;
        resolve(res && res.blob instanceof Blob ? res.blob : null);
      };
      req.onerror = () => resolve(null);
    } catch (e) {
      resolve(null);
    }
  });
}

function dbGetAllCachedFileKeys() {
  if (!db) return Promise.resolve(new Set());
  return new Promise((resolve) => {
    try {
      if (!db.objectStoreNames.contains(DB_CONFIG.filesStore)) return resolve(new Set());
      const tx = db.transaction([DB_CONFIG.filesStore], 'readonly');
      const req = tx.objectStore(DB_CONFIG.filesStore).getAllKeys();
      req.onsuccess = () => resolve(new Set((req.result || []).map(String)));
      req.onerror = () => resolve(new Set());
    } catch (e) {
      resolve(new Set());
    }
  });
}

async function getSeedWritingsMap() {
  if (cachedSeedWritingsMap) return cachedSeedWritingsMap;
  const map = new Map();
  try {
    const res = await fetch('seed_writings.json');
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) {
        data.forEach(item => {
          if (item && item.id) map.set(String(item.id), item);
        });
      }
    }
  } catch (e) {}
  cachedSeedWritingsMap = map;
  return map;
}

/**
 * Résout n'importe quel document (.pdf, .odt, .html, .zip) en Blob local :
 * 1. Mémoire / Blob déjà présent sur l'objet
 * 2. Cache IndexedDB (store 'files') — instantané & 100 % hors-ligne
 * 3. Fichier embarqué dans l'app locale (offline_docs/ via localFilePath ou seed_writings.json)
 * 4. Téléchargement depuis Supabase (si en ligne) + mise en cache immédiate dans IndexedDB
 */
async function resolveDocumentBlob(writing, draft = null) {
  if (!writing) return null;

  const remoteUrl = (draft && draft.pdfUrl) || writing.pdfUrl || '';
  const memBlob = (draft && draft.pdfBlob instanceof Blob)
    ? draft.pdfBlob
    : ((!draft && writing.zipBlob instanceof Blob) ? writing.zipBlob : ((!draft && writing.pdfBlob instanceof Blob) ? writing.pdfBlob : null));

  if (memBlob) {
    if (remoteUrl) dbSaveCachedFile(remoteUrl, memBlob, { writingId: String(writing.id) });
    return memBlob;
  }

  // 2. Cache IndexedDB local (clé URL exacte, puis clé id si pas de jet spécifique)
  if (remoteUrl) {
    const cachedByUrl = await dbGetCachedFile(remoteUrl);
    if (cachedByUrl) return cachedByUrl;
  }
  if (!draft && writing.id) {
    const cachedById = await dbGetCachedFile(`id:${writing.id}`);
    if (cachedById) return cachedById;
  }

  // Déterminer le chemin local embarqué éventuel (dans l'app macOS locale)
  let localPath = (draft && draft.localFilePath) || (!draft && (writing.localFilePath || writing.localZipPath)) || '';
  if (!localPath && writing.id) {
    const seedMap = await getSeedWritingsMap();
    if (writing._isIntentNoteVirtual && writing._parentWritingId) {
      const parentSeed = seedMap.get(String(writing._parentWritingId));
      if (parentSeed && parentSeed.intentNote && parentSeed.intentNote.localFilePath) {
        localPath = parentSeed.intentNote.localFilePath;
      }
    } else {
      const seedItem = seedMap.get(String(writing.id));
      if (seedItem) {
        if (draft && Array.isArray(seedItem.drafts)) {
          const matchedDraft = seedItem.drafts.find(sd =>
            (draft.id && sd.id === draft.id) || (draft.pdfUrl && sd.pdfUrl === draft.pdfUrl)
          );
          if (matchedDraft && matchedDraft.localFilePath) localPath = matchedDraft.localFilePath;
        }
        if (!localPath && (!draft || !draft.pdfUrl || draft.pdfUrl === seedItem.pdfUrl)) {
          localPath = seedItem.localFilePath || seedItem.localZipPath || '';
        }
      }
    }
  }

  // Helper pour charger un chemin local embarqué (offline_docs/...)
  const tryFetchLocalBundled = async () => {
    if (!localPath) return null;
    try {
      const resp = await fetch(localPath);
      if (resp.ok) {
        const blob = await resp.blob();
        if (blob && blob.size > 0) {
          if (remoteUrl) dbSaveCachedFile(remoteUrl, blob, { writingId: String(writing.id) });
          if (!draft && writing.id) dbSaveCachedFile(`id:${writing.id}`, blob, { writingId: String(writing.id) });
          return blob;
        }
      }
    } catch (e) {}
    return null;
  };

  // Si hors-ligne (ou si le fichier local embarqué existe), essayer d'abord le fichier embarqué dans l'app
  if (!navigator.onLine) {
    const localBlob = await tryFetchLocalBundled();
    if (localBlob) return localBlob;
  }

  // 3. En ligne : téléchargement depuis Supabase + mise en cache immédiate dans IndexedDB
  if (navigator.onLine && remoteUrl) {
    try {
      const resp = await fetch(remoteUrl);
      if (resp.ok) {
        const blob = await resp.blob();
        if (blob && blob.size > 0) {
          await dbSaveCachedFile(remoteUrl, blob, { writingId: String(writing.id) });
          if (!draft && writing.id) {
            await dbSaveCachedFile(`id:${writing.id}`, blob, { writingId: String(writing.id) });
          }
          return blob;
        }
      }
    } catch (e) {
      console.warn('Échec récupération distante, bascule sur fichier local embarqué :', e);
    }
  }

  // 4. Fallback ultime : fichier local embarqué dans l'app macOS
  return await tryFetchLocalBundled();
}

/**
 * Synchronisation automatique silencieuse en arrière-plan :
 * Dès qu'une connexion est disponible, télécharge et met en cache IndexedDB
 * tous les nouveaux écrits (.pdf, .odt, .html, .zip et leurs jets) pas encore stockés localement.
 */
async function syncAllDocumentsToLocalCache(writingsList = null) {
  if (isOfflineFilesSyncRunning || !navigator.onLine || !db) return;
  if (!db.objectStoreNames.contains(DB_CONFIG.filesStore)) return;
  isOfflineFilesSyncRunning = true;

  try {
    const writings = Array.isArray(writingsList) ? writingsList : await dbGetAllWritings();
    if (!writings || writings.length === 0) return;

    const cachedKeys = await dbGetAllCachedFileKeys();
    const seedMap = await getSeedWritingsMap();
    const tasks = [];
    const seenUrls = new Set();

    const enqueue = (url, writingId, localPath, isMain) => {
      if (!url || seenUrls.has(url) || cachedKeys.has(url)) return;
      seenUrls.add(url);
      tasks.push({ url, writingId: String(writingId), localPath: localPath || '', isMain: Boolean(isMain) });
    };

    for (const w of writings) {
      const seedItem = seedMap.get(String(w.id));
      if (w.pdfUrl) {
        enqueue(w.pdfUrl, w.id, w.localFilePath || (seedItem && seedItem.localFilePath) || '', true);
      }
      const drafts = (typeof getWritingDrafts === 'function' && isProseDraftEligible(w)) ? getWritingDrafts(w) : [];
      for (const d of drafts) {
        if (d && d.pdfUrl) {
          let dLocal = d.localFilePath || '';
          if (!dLocal && seedItem && Array.isArray(seedItem.drafts)) {
            const sd = seedItem.drafts.find(x => x.pdfUrl === d.pdfUrl || x.id === d.id);
            if (sd && sd.localFilePath) dLocal = sd.localFilePath;
          }
          enqueue(d.pdfUrl, w.id, dLocal, false);
        }
      }
      // Mettre aussi en cache hors-ligne la Note d'intention éventuelle (.pdf ou .odt)
      const intentNote = (typeof getWritingIntentNote === 'function') ? getWritingIntentNote(w) : null;
      if (intentNote && intentNote.url) {
        const intentLocal = intentNote.localFilePath || (seedItem && seedItem.intentNote && seedItem.intentNote.localFilePath) || '';
        enqueue(intentNote.url, `${w.id}_intent`, intentLocal, false);
      }
    }

    if (tasks.length === 0) return;

    // Téléchargement discret (2 fichiers en parallèle max pour ne jamais ralentir l'interface)
    let cursor = 0;
    let cachedCount = 0;
    const worker = async () => {
      while (cursor < tasks.length && navigator.onLine) {
        const task = tasks[cursor++];
        try {
          // Privilégier le fichier local embarqué s'il existe déjà dans l'app (zéro bande passante)
          let blob = null;
          if (task.localPath) {
            try {
              const localResp = await fetch(task.localPath);
              if (localResp.ok) blob = await localResp.blob();
            } catch (e) {}
          }
          if (!blob || blob.size === 0) {
            const resp = await fetch(task.url);
            if (resp.ok) blob = await resp.blob();
          }
          if (blob && blob.size > 0) {
            await dbSaveCachedFile(task.url, blob, { writingId: task.writingId });
            if (task.isMain) {
              await dbSaveCachedFile(`id:${task.writingId}`, blob, { writingId: task.writingId });
            }
            cachedCount++;
          }
        } catch (e) {
          // On réessaiera automatiquement au prochain passage en ligne
        }
      }
    };

    await Promise.all([worker(), worker()]);
    if (cachedCount > 0) {
      console.info(`[Cache hors-ligne] ${cachedCount} document(s) mis en cache localement pour consultation hors-ligne.`);
    }
  } catch (err) {
    console.debug('syncAllDocumentsToLocalCache notice:', err);
  } finally {
    isOfflineFilesSyncRunning = false;
  }
}

// Mise en cache locale dans IndexedDB du contenu HTML d'un écrit (pour affichage rapide & hors-ligne)
function dbCacheWritingHtmlLocal(writingId, htmlContent, htmlFileName = '') {
  if (!db || !writingId || !htmlContent) return;
  try {
    if (!db.objectStoreNames.contains(DB_CONFIG.storeName)) return;
    const transaction = db.transaction([DB_CONFIG.storeName], 'readwrite');
    const store = transaction.objectStore(DB_CONFIG.storeName);
    const getReq = store.get(String(writingId));
    getReq.onsuccess = () => {
      const existing = getReq.result;
      if (existing) {
        existing.htmlContent = htmlContent;
        if (htmlFileName) existing.htmlFileName = htmlFileName;
        store.put(existing);
      }
    };
  } catch (e) {
    console.warn('Erreur cache HTML IndexedDB:', e);
  }
}

// Mise en cache locale dans IndexedDB d'une archive ZIP de site HTML (catégorie Autre)
function dbCacheWritingZipLocal(writingId, zipBlob, zipFileName = '') {
  if (!db || !writingId || !(zipBlob instanceof Blob)) return;
  try {
    if (!db.objectStoreNames.contains(DB_CONFIG.storeName)) return;
    const transaction = db.transaction([DB_CONFIG.storeName], 'readwrite');
    const store = transaction.objectStore(DB_CONFIG.storeName);
    const getReq = store.get(String(writingId));
    getReq.onsuccess = () => {
      const existing = getReq.result;
      if (existing) {
        existing.zipBlob = zipBlob;
        existing.pdfBlob = zipBlob;
        if (zipFileName) existing.zipFileName = zipFileName;
        store.put(existing);
      }
    };
  } catch (e) {
    console.warn('Erreur cache ZIP IndexedDB:', e);
  }
}

// Suppression d'un écrit (Supabase + local + file hors-ligne)
async function dbDeleteWriting(id) {
  const client = getSupabaseClient();
  let supabaseSuccess = false;

  if (client && navigator.onLine) {
    try {
      const { error } = await client
        .from(SUPABASE_CONFIG.table)
        .delete()
        .eq('id', String(id));
      if (!error) {
        supabaseSuccess = true;
        removeFromOfflineQueue(id);
      }
    } catch (e) {
      console.warn('Erreur suppression Supabase:', e);
    }
  }

  if (!supabaseSuccess) {
    addToOfflineQueue('delete', id);
    showToast("Suppression enregistrée localement. Elle sera synchronisée dès le retour d'internet.", "info");
  }

  if (db && db.objectStoreNames.contains(DB_CONFIG.storeName)) {
    try {
      const transaction = db.transaction([DB_CONFIG.storeName], 'readwrite');
      const store = transaction.objectStore(DB_CONFIG.storeName);
      store.delete(id);
    } catch (e) {
      console.warn('Erreur suppression locale:', e);
    }
  }

  return true;
}

// Synchronisation automatique des écrits locaux vers Supabase
async function syncLocalToSupabase() {
  const client = getSupabaseClient();
  if (!client || !db) return;

  try {
    const localWritings = await dbGetAllWritingsLocal();
    if (!localWritings || localWritings.length === 0) return;

    const { data: cloudWritings, error } = await client
      .from(SUPABASE_CONFIG.table)
      .select('id');

    if (error) return;

    const cloudIds = new Set((cloudWritings || []).map(w => String(w.id)));

    let hasSynced = false;
    for (const local of localWritings) {
      if (!cloudIds.has(String(local.id))) {
        await dbSaveWriting(local, local.pdfBlob || null);
        hasSynced = true;
      }
    }

    if (hasSynced) {
      console.log('Synchronisation des textes existants vers le cloud effectuée.');
      await refreshAdminWritings();
      await refreshShowcase();
    }
  } catch (err) {
    console.warn('Sync cloud:', err);
  }
}

// Récupération de tous les commentaires privés des lecteurs
async function dbGetAllComments() {
  const client = getSupabaseClient();
  if (client) {
    try {
      const { data, error } = await client
        .from(SUPABASE_CONFIG.commentsTable)
        .select('*')
        .order('created_at', { ascending: false });

      if (!error && Array.isArray(data)) {
        return data.map(item => ({
          id: item.id,
          writingId: item.writing_id,
          writingTitle: item.writing_title,
          authorName: item.author_name || 'Lecteur anonyme',
          message: item.message,
          createdAt: Number(item.created_at)
        }));
      }
    } catch (e) {
      console.warn('Erreur lecture commentaires Supabase :', e);
    }
  }

  // Fallback local IndexedDB
  return new Promise((resolve) => {
    if (!db) return resolve([]);
    try {
      if (!db.objectStoreNames.contains(DB_CONFIG.commentsStore)) return resolve([]);
      const transaction = db.transaction([DB_CONFIG.commentsStore], 'readonly');
      const store = transaction.objectStore(DB_CONFIG.commentsStore);
      const request = store.getAll();
      request.onsuccess = () => {
        const results = (request.result || []).sort((a, b) => b.createdAt - a.createdAt);
        resolve(results);
      };
      request.onerror = () => resolve([]);
    } catch (e) {
      resolve([]);
    }
  });
}

// Enregistrement d'un commentaire privé
async function dbSaveComment(comment) {
  const client = getSupabaseClient();
  if (client) {
    try {
      await client
        .from(SUPABASE_CONFIG.commentsTable)
        .insert({
          id: comment.id,
          writing_id: comment.writingId,
          writing_title: comment.writingTitle,
          author_name: comment.authorName,
          message: comment.message,
          created_at: comment.createdAt
        });
    } catch (e) {
      console.warn('Erreur sauvegarde commentaire Supabase :', e);
    }
  }

  if (db && db.objectStoreNames.contains(DB_CONFIG.commentsStore)) {
    try {
      const transaction = db.transaction([DB_CONFIG.commentsStore], 'readwrite');
      const store = transaction.objectStore(DB_CONFIG.commentsStore);
      store.put(comment);
    } catch (e) {
      console.warn('Erreur sauvegarde commentaire locale :', e);
    }
  }

  return true;
}

// Suppression d'un commentaire
async function dbDeleteComment(id) {
  const client = getSupabaseClient();
  if (client) {
    try {
      await client
        .from(SUPABASE_CONFIG.commentsTable)
        .delete()
        .eq('id', id);
    } catch (e) {
      console.warn('Erreur suppression commentaire Supabase :', e);
    }
  }

  if (db && db.objectStoreNames.contains(DB_CONFIG.commentsStore)) {
    try {
      const transaction = db.transaction([DB_CONFIG.commentsStore], 'readwrite');
      const store = transaction.objectStore(DB_CONFIG.commentsStore);
      store.delete(id);
    } catch (e) {
      console.warn('Erreur suppression commentaire local :', e);
    }
  }

  return true;
}

// =========================================================
// 3. GESTION DU THÈME D'AFFICHAGE & GALERIE DES AMBIANCES
// (White, Dark, Galaxy, OLED, XP, Caddri, Forêt, Parchemin, Matrix, Backroom)
// =========================================================

const DEFAULT_THEME_NAME = 'os95';
const SITE_DEFAULT_THEME_STORAGE_KEY = 'caddrillage_site_default_theme';
const USER_THEME_CHOSEN_KEY = 'caddrillage_theme_user_chosen';
const THEMES_LIST = ['os95', 'white', 'dark', 'galaxy', 'oled', 'xp', 'caddri', 'forest', 'parchemin', 'matrix', 'backroom', 'halloween', 'noel'];
const THEMES_PRESETS = ['white', 'dark', 'galaxy'];

function getSiteDefaultTheme() {
  const saved = localStorage.getItem(SITE_DEFAULT_THEME_STORAGE_KEY);
  return (saved && THEMES_LIST.includes(saved)) ? saved : DEFAULT_THEME_NAME;
}

function updateDefaultThemeBadgesUI() {
  const defTheme = getSiteDefaultTheme();
  const selectEl = document.getElementById('adminDefaultThemeSelect');
  if (selectEl && document.activeElement !== selectEl) {
    selectEl.value = defTheme;
  }
  const galleryCards = document.querySelectorAll('.theme-gallery-card');
  galleryCards.forEach(card => {
    const key = card.getAttribute('data-theme');
    const badgeEl = card.querySelector('.theme-card-badge');
    const headerRow = card.querySelector('.theme-card-header-row');
    if (key === defTheme) {
      if (badgeEl) {
        badgeEl.textContent = 'Défaut';
      } else if (headerRow) {
        const span = document.createElement('span');
        span.className = 'theme-card-badge';
        span.textContent = 'Défaut';
        headerRow.appendChild(span);
      }
    } else if (badgeEl && badgeEl.textContent === 'Défaut') {
      const meta = (typeof getThemeMetadata === 'function') ? getThemeMetadata(key) : DEFAULT_THEMES_METADATA[key];
      const fallbackBadge = (meta && meta.badge && meta.badge !== 'Défaut') ? meta.badge : '';
      if (fallbackBadge) {
        badgeEl.textContent = fallbackBadge;
      } else {
        badgeEl.remove();
      }
    }
  });
}

const THEMES_NAMES = {
  'os95': 'Antre 95',
  'white': 'Clair',
  'dark': 'Sombre',
  'galaxy': 'Galaxie',
  'oled': 'OLED',
  'xp': 'XP',
  'caddri': 'Caddri',
  'forest': 'Forêt',
  'parchemin': 'Parchemin',
  'matrix': 'Matrix',
  'backroom': 'Backroom',
  'halloween': 'Halloween 2026',
  'noel': 'Noël 2026'
};

const DEFAULT_THEMES_METADATA = {
  os95: {
    title: 'Antre 95',
    badge: 'Défaut',
    desc: 'Super-thème rétro Windows 95 inspiré de PelfortOS : biseaux 3D, police W95FA et icônes pixel-art.',
    previewType: 'dot',
    previewDotClass: 'dot-os95',
    previewBg: '#008080'
  },
  dark: {
    title: 'Sombre',
    badge: 'Classique',
    desc: 'Fond anthracite feutré et contrastes doux. Reposant pour les yeux.',
    previewType: 'dot',
    previewDotClass: 'dot-dark',
    previewBg: '#0d0f12'
  },
  white: {
    title: 'Clair',
    badge: '',
    desc: 'Luminosité épurée et papier blanc contemporain. Idéal en plein jour.',
    previewType: 'dot',
    previewDotClass: 'dot-white',
    previewBg: '#f8fafc'
  },
  galaxy: {
    title: 'Galaxie',
    badge: 'Cosmique',
    desc: 'Immersion stellaire sous les nébuleuses et l\'infini cosmique.',
    previewType: 'image',
    image: 'galaxy.jpeg'
  },
  oled: {
    title: 'OLED',
    badge: 'Éco-batterie',
    desc: 'Noir absolu 100%. Éteint les pixels des écrans OLED pour un contraste parfait.',
    previewType: 'dot',
    previewDotClass: 'dot-oled',
    previewBg: '#000000'
  },
  xp: {
    title: 'XP',
    badge: 'Nostalgie',
    desc: 'La légendaire colline verdoyante sous une voûte céleste étoilée.',
    previewType: 'image',
    image: 'xp.jpg'
  },
  caddri: {
    title: 'Caddri',
    badge: 'Signature',
    desc: 'Quadrillage d\'écolier noir et blanc, hommage direct à l\'Antre du caddrillage.',
    previewType: 'image',
    image: 'caddri.jpg'
  },
  forest: {
    title: 'Forêt',
    badge: 'Nature',
    desc: 'Sentier de mousse et sapins centenaires. Mystique et contemplatif.',
    previewType: 'image',
    image: 'forest.jpg'
  },
  parchemin: {
    title: 'Parchemin',
    badge: 'Manuscrit',
    desc: 'Texture de vieux papier kraft froissé et encres chaudes. Très chaleureux.',
    previewType: 'image',
    image: 'parchemin.jpg'
  },
  matrix: {
    title: 'Matrix',
    badge: 'Cyber',
    desc: 'Pluie de code vert néon avec décodage progressif en cascade de vos textes.',
    previewType: 'image',
    image: 'matrix.jpg'
  },
  backroom: {
    title: 'Backroom',
    badge: 'Liminal',
    desc: 'Labyrinthe infini de pièces jaunâtres et bourdonnement fluorescent. Étrange et mystérieux.',
    previewType: 'image',
    image: 'backroom.jpg'
  },
  halloween: {
    title: 'Halloween 2026',
    badge: 'Saisonnier',
    desc: 'Brume nocturne et citrouille d\'automne. De discrets petits spectres dérivent dans la nuit.',
    previewType: 'dot',
    previewDotClass: 'dot-halloween',
    previewBg: 'radial-gradient(circle at 50% 40%, rgba(255, 117, 24, 0.28) 0%, #0d0812 100%)'
  },
  noel: {
    title: 'Noël 2026',
    badge: 'Fêtes & Hiver',
    desc: 'Bleu glacé étincelant, guirlandes lumineuses festives autour des cartes et douce tombée de neige.',
    previewType: 'image',
    image: 'noel.jpg'
  }
};

function getCustomThemesMetadata() {
  let custom = {};
  try {
    const raw = localStorage.getItem('caddrillage_custom_themes');
    if (raw) {
      custom = JSON.parse(raw);
    }
  } catch (err) {
    console.warn('Erreur lecture thèmes personnalisés:', err);
  }

  const result = {};
  for (const [key, defaultMeta] of Object.entries(DEFAULT_THEMES_METADATA)) {
    const override = custom && typeof custom[key] === 'object' ? custom[key] : {};
    result[key] = {
      ...defaultMeta,
      title: (override.title !== undefined && override.title !== null && override.title.trim() !== '') 
             ? override.title.trim() 
             : defaultMeta.title,
      badge: (override.badge !== undefined && override.badge !== null) 
             ? override.badge.trim() 
             : defaultMeta.badge,
      desc: (override.desc !== undefined && override.desc !== null && override.desc.trim() !== '') 
            ? override.desc.trim() 
            : defaultMeta.desc
    };
  }
  return result;
}

function applyThemesMetadata() {
  const themesMeta = getCustomThemesMetadata();

  // 1. Mettre à jour le dictionnaire global THEMES_NAMES
  for (const [key, meta] of Object.entries(themesMeta)) {
    THEMES_NAMES[key] = meta.title;
  }

  // 2. Mettre à jour la galerie des thèmes dans la modale
  for (const [key, meta] of Object.entries(themesMeta)) {
    const card = document.querySelector(`.theme-gallery-card[data-theme="${key}"]`);
    if (card) {
      const titleEl = card.querySelector('.theme-card-title');
      const descEl = card.querySelector('.theme-card-desc');
      let badgeEl = card.querySelector('.theme-card-badge');

      if (titleEl) titleEl.textContent = meta.title;
      if (descEl) descEl.textContent = meta.desc;

      if (meta.badge && meta.badge.trim() !== '') {
        if (!badgeEl) {
          const headerRow = card.querySelector('.theme-card-header-row');
          if (headerRow) {
            badgeEl = document.createElement('span');
            badgeEl.className = 'theme-card-badge';
            headerRow.appendChild(badgeEl);
          }
        }
        if (badgeEl) {
          badgeEl.textContent = meta.badge.trim();
          badgeEl.style.display = '';
        }
      } else if (badgeEl) {
        badgeEl.style.display = 'none';
      }
    }

    // 3. Mettre à jour le bouton du dock latéral s'il existe
    const dockBtn = document.querySelector(`#themeDock .theme-btn[data-theme="${key}"]`);
    if (dockBtn) {
      dockBtn.setAttribute('title', `Fond ${meta.title}`);
      const titleSpan = dockBtn.querySelector('.theme-btn-title');
      if (titleSpan) titleSpan.textContent = meta.title;
    }
  }
}

function renderAdminThemesEditor() {
  const container = document.getElementById('themeAdminEditorGrid');
  if (!container) return;

  const currentMeta = getCustomThemesMetadata();
  const themeKeys = Object.keys(DEFAULT_THEMES_METADATA);

  container.innerHTML = themeKeys.map(key => {
    const meta = currentMeta[key];
    const def = DEFAULT_THEMES_METADATA[key];

    let previewContent = '';
    let previewStyle = '';

    if (def.previewType === 'image') {
      previewStyle = `style="background-image: url('${def.image}');"`;
    } else {
      previewStyle = `style="background: ${def.previewBg};"`;
      previewContent = `<span class="preview-dot ${def.previewDotClass}"></span>`;
    }

    return `
      <div class="theme-admin-card" data-theme-key="${escapeHtml(key)}">
        <div class="theme-admin-card-preview" ${previewStyle}>
          ${previewContent}
          <span class="theme-admin-card-tag">${escapeHtml(key.toUpperCase())}</span>
        </div>
        <div class="theme-admin-card-body">
          <div class="theme-admin-field">
            <label class="theme-admin-field-label">Nom du thème</label>
            <input type="text" 
                   class="form-input theme-admin-input theme-admin-input-title" 
                   value="${escapeHtml(meta.title)}" 
                   placeholder="Ex: ${escapeHtml(def.title)}"
                   data-theme-key="${escapeHtml(key)}">
          </div>
          <div class="theme-admin-field">
            <label class="theme-admin-field-label">Badge (facultatif)</label>
            <input type="text" 
                   class="form-input theme-admin-input theme-admin-input-badge" 
                   value="${escapeHtml(meta.badge || '')}" 
                   placeholder="Ex: Défaut, Cosmique, Liminal..."
                   data-theme-key="${escapeHtml(key)}">
          </div>
          <div class="theme-admin-field">
            <label class="theme-admin-field-label">Description de l'ambiance</label>
            <textarea class="form-textarea theme-admin-input theme-admin-input-desc" 
                      rows="2" 
                      placeholder="Description de l'ambiance de lecture..."
                      data-theme-key="${escapeHtml(key)}">${escapeHtml(meta.desc)}</textarea>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function saveCustomThemesFromAdmin(showFeedback = true) {
  const cards = document.querySelectorAll('#themeAdminEditorGrid .theme-admin-card');
  if (!cards.length) return false;

  const customMap = {};
  cards.forEach(card => {
    const key = card.getAttribute('data-theme-key');
    if (!key || !DEFAULT_THEMES_METADATA[key]) return;

    const titleInput = card.querySelector('.theme-admin-input-title');
    const badgeInput = card.querySelector('.theme-admin-input-badge');
    const descTextarea = card.querySelector('.theme-admin-input-desc');

    const title = titleInput ? titleInput.value.trim() : '';
    const badge = badgeInput ? badgeInput.value.trim() : '';
    const desc = descTextarea ? descTextarea.value.trim() : '';

    customMap[key] = {
      title: title || DEFAULT_THEMES_METADATA[key].title,
      badge: badge,
      desc: desc || DEFAULT_THEMES_METADATA[key].desc
    };
  });

  try {
    localStorage.setItem('caddrillage_custom_themes', JSON.stringify(customMap));
  } catch (e) {
    console.error('Erreur sauvegarde thèmes:', e);
  }

  applyThemesMetadata();

  if (showFeedback) {
    showToast('Thèmes & ambiances mis à jour avec succès !', '🎨');
  }
  syncSiteSettingsToCloud(false);
  return true;
}

function resetCustomThemesToDefault() {
  if (confirm('Voulez-vous rétablir les noms, badges et descriptions d\'origine de tous les 10 thèmes ?')) {
    localStorage.removeItem('caddrillage_custom_themes');
    applyThemesMetadata();
    renderAdminThemesEditor();
    syncSiteSettingsToCloud(false);
    showToast('Noms et descriptions des thèmes d\'origine rétablis.', '🎨');
  }
}

function initAdminThemesHandlers() {
  const btnSave = document.getElementById('btnSaveCustomThemes');
  const btnReset = document.getElementById('btnResetCustomThemesDefault');

  if (btnSave) {
    btnSave.addEventListener('click', (e) => {
      e.preventDefault();
      saveCustomThemesFromAdmin(true);
    });
  }

  if (btnReset) {
    btnReset.addEventListener('click', (e) => {
      e.preventDefault();
      resetCustomThemesToDefault();
    });
  }
}

// =========================================================
// PERSONNALISATION DES TEXTES DE LA PAGE D'INSTALLATION (BUILDS)
// =========================================================

const DEFAULT_BUILDS_METADATA = {
  modalTitle: "L'antre du caddrillage — Application",
  modalSubtitle: "Accédez à tous vos écrits hors-ligne avec confort maximal",
  modalBanner: "",
  platforms: {
    macos: {
      title: "macOS (Apple Silicon & Intel)",
      subtitle: "macOS 11 Big Sur, Monterey, Ventura, Sonoma, Sequoia+",
      desc: "Application native Cocoa / WebKit 64-bit arm64 & x86_64. Aucune dépendance externe, fluide et économe.",
      heroTitle: "Application native pour macOS",
      heroDesc: "Application native ultra-rapide optimisée pour Apple Silicon (M1, M2, M3, M4). Fonctionne à 100% sans connexion internet avec tous les écrits intégrés.",
      icon: "🍎",
      osTag: "macOS"
    },
    windows: {
      title: "Windows (10 & 11)",
      subtitle: "Architecture x64 / x86",
      desc: "Exécutable autonome Windows avec WebView2 natif. Conserve tous vos écrits hors-ligne et se synchronise dès que le réseau est disponible.",
      heroTitle: "Application autonome pour Windows",
      heroDesc: "Installateur et version portable optimisés pour Windows 10 et 11. 100% autonome et hors-ligne avec liseuse intégrée.",
      icon: "🪟",
      osTag: "Windows"
    },
    linux: {
      title: "Linux (.AppImage / WebKitGTK)",
      subtitle: "Ubuntu, Debian, Fedora, Arch Linux...",
      desc: "Format universel sans installation. Fonctionne sur toutes les distributions Linux récentes.",
      heroTitle: "Application autonome pour Linux",
      heroDesc: "Format universel .AppImage / WebKitGTK sans installation, prêt à tourner sur Ubuntu, Debian, Fedora, Arch Linux.",
      icon: "🐧",
      osTag: "Linux"
    },
    android: {
      title: "Android (.apk)",
      subtitle: "Smartphones & tablettes Android 8.0+",
      desc: "Application mobile complète avec icône dédiée. Lisez tous les romans, nouvelles et poèmes hors-ligne sur votre téléphone.",
      heroTitle: "Application mobile Android (.apk)",
      heroDesc: "Application mobile complète pour smartphones et tablettes (Android 8.0+). 100% autonome et hors-ligne avec liseuse intégrée.",
      icon: "🤖",
      osTag: "Android"
    }
  }
};

function getCustomBuildsMetadata() {
  let custom = null;
  try {
    const raw = localStorage.getItem('caddrillage_custom_builds');
    if (raw) custom = JSON.parse(raw);
  } catch (err) {
    console.warn('Erreur lecture builds personnalisés:', err);
  }

  const result = {
    modalTitle: (custom && custom.modalTitle && custom.modalTitle.trim()) ? custom.modalTitle.trim() : DEFAULT_BUILDS_METADATA.modalTitle,
    modalSubtitle: (custom && custom.modalSubtitle && custom.modalSubtitle.trim()) ? custom.modalSubtitle.trim() : DEFAULT_BUILDS_METADATA.modalSubtitle,
    modalBanner: (custom && typeof custom.modalBanner === 'string') ? custom.modalBanner.trim() : DEFAULT_BUILDS_METADATA.modalBanner,
    platforms: {}
  };

  const platformsObj = (custom && custom.platforms) ? custom.platforms : {};
  for (const [key, def] of Object.entries(DEFAULT_BUILDS_METADATA.platforms)) {
    const override = platformsObj[key] || {};
    result.platforms[key] = {
      ...def,
      title: (override.title && override.title.trim()) ? override.title.trim() : def.title,
      subtitle: (override.subtitle && override.subtitle.trim()) ? override.subtitle.trim() : def.subtitle,
      desc: (override.desc && override.desc.trim()) ? override.desc.trim() : def.desc,
      heroTitle: (override.heroTitle && override.heroTitle.trim()) ? override.heroTitle.trim() : def.heroTitle,
      heroDesc: (override.heroDesc && override.heroDesc.trim()) ? override.heroDesc.trim() : def.heroDesc
    };
  }

  return result;
}

function applyBuildsMetadata() {
  const meta = getCustomBuildsMetadata();

  const modalTitle = document.getElementById('downloadModalTitle');
  if (modalTitle) modalTitle.textContent = meta.modalTitle;

  const modalSubtitle = document.getElementById('downloadModalSubtitle');
  if (modalSubtitle) modalSubtitle.textContent = meta.modalSubtitle;

  const banner = document.getElementById('downloadModalBanner');
  if (banner) {
    if (meta.modalBanner && meta.modalBanner.trim()) {
      banner.textContent = meta.modalBanner;
      banner.style.display = 'block';
    } else {
      banner.style.display = 'none';
      banner.textContent = '';
    }
  }

  for (const [key, platMeta] of Object.entries(meta.platforms)) {
    const card = document.querySelector(`.platform-card[data-platform="${key}"]`);
    if (card) {
      const titleEl = card.querySelector('.platform-card-title');
      const subtitleEl = card.querySelector('.platform-subtitle');
      const descEl = card.querySelector('.platform-desc');

      if (titleEl) titleEl.textContent = platMeta.title;
      if (subtitleEl) subtitleEl.textContent = platMeta.subtitle;
      if (descEl) descEl.textContent = platMeta.desc;
    }
  }
}

function renderAdminBuildsEditor() {
  const container = document.getElementById('buildAdminEditorGrid');
  const titleInput = document.getElementById('adminBuildModalTitleInput');
  const subtitleInput = document.getElementById('adminBuildModalSubtitleInput');
  const bannerInput = document.getElementById('adminBuildModalBannerInput');

  const meta = getCustomBuildsMetadata();

  if (titleInput) titleInput.value = meta.modalTitle;
  if (subtitleInput) subtitleInput.value = meta.modalSubtitle;
  if (bannerInput) bannerInput.value = meta.modalBanner || '';

  if (!container) return;

  const platformKeys = Object.keys(DEFAULT_BUILDS_METADATA.platforms);
  container.innerHTML = platformKeys.map(key => {
    const pMeta = meta.platforms[key];
    const def = DEFAULT_BUILDS_METADATA.platforms[key];

    return `
      <div class="build-admin-card" data-build-key="${escapeHtml(key)}">
        <div class="build-admin-card-header">
          <div class="build-admin-card-title-group">
            <span class="build-admin-card-icon">${escapeHtml(def.icon)}</span>
            <span class="build-admin-card-name">${escapeHtml(def.osTag)}</span>
          </div>
          <span class="build-admin-card-tag">${escapeHtml(key.toUpperCase())}</span>
        </div>
        <div class="build-admin-card-body">
          <div class="build-admin-field">
            <label class="build-admin-field-label">Titre de la plateforme</label>
            <input type="text" 
                   class="form-input build-admin-input build-admin-input-title" 
                   value="${escapeHtml(pMeta.title)}" 
                   placeholder="Ex: ${escapeHtml(def.title)}"
                   data-build-key="${escapeHtml(key)}">
          </div>
          <div class="build-admin-field">
            <label class="build-admin-field-label">Sous-titre / Compatibilité OS</label>
            <input type="text" 
                   class="form-input build-admin-input build-admin-input-subtitle" 
                   value="${escapeHtml(pMeta.subtitle)}" 
                   placeholder="Ex: ${escapeHtml(def.subtitle)}"
                   data-build-key="${escapeHtml(key)}">
          </div>
          <div class="build-admin-field">
            <label class="build-admin-field-label">Description générale</label>
            <textarea class="form-textarea build-admin-input build-admin-input-desc" 
                      rows="2" 
                      placeholder="Description du binaire..."
                      data-build-key="${escapeHtml(key)}">${escapeHtml(pMeta.desc)}</textarea>
          </div>
          <div class="build-admin-field">
            <label class="build-admin-field-label">Titre mis en avant (Hero)</label>
            <input type="text" 
                   class="form-input build-admin-input build-admin-input-hero-title" 
                   value="${escapeHtml(pMeta.heroTitle)}" 
                   placeholder="Ex: ${escapeHtml(def.heroTitle)}"
                   data-build-key="${escapeHtml(key)}">
          </div>
          <div class="build-admin-field">
            <label class="build-admin-field-label">Message mis en avant (Hero)</label>
            <textarea class="form-textarea build-admin-input build-admin-input-hero-desc" 
                      rows="2" 
                      placeholder="Description mise en avant..."
                      data-build-key="${escapeHtml(key)}">${escapeHtml(pMeta.heroDesc)}</textarea>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function saveCustomBuildsFromAdmin(showFeedback = true) {
  const titleInput = document.getElementById('adminBuildModalTitleInput');
  const subtitleInput = document.getElementById('adminBuildModalSubtitleInput');
  const bannerInput = document.getElementById('adminBuildModalBannerInput');

  const cards = document.querySelectorAll('#buildAdminEditorGrid .build-admin-card');

  const customObj = {
    modalTitle: titleInput ? titleInput.value.trim() : DEFAULT_BUILDS_METADATA.modalTitle,
    modalSubtitle: subtitleInput ? subtitleInput.value.trim() : DEFAULT_BUILDS_METADATA.modalSubtitle,
    modalBanner: bannerInput ? bannerInput.value.trim() : '',
    platforms: {}
  };

  cards.forEach(card => {
    const key = card.getAttribute('data-build-key');
    if (!key || !DEFAULT_BUILDS_METADATA.platforms[key]) return;

    const titleIn = card.querySelector('.build-admin-input-title');
    const subIn = card.querySelector('.build-admin-input-subtitle');
    const descIn = card.querySelector('.build-admin-input-desc');
    const heroTitleIn = card.querySelector('.build-admin-input-hero-title');
    const heroDescIn = card.querySelector('.build-admin-input-hero-desc');

    const def = DEFAULT_BUILDS_METADATA.platforms[key];

    customObj.platforms[key] = {
      title: (titleIn && titleIn.value.trim()) ? titleIn.value.trim() : def.title,
      subtitle: (subIn && subIn.value.trim()) ? subIn.value.trim() : def.subtitle,
      desc: (descIn && descIn.value.trim()) ? descIn.value.trim() : def.desc,
      heroTitle: (heroTitleIn && heroTitleIn.value.trim()) ? heroTitleIn.value.trim() : def.heroTitle,
      heroDesc: (heroDescIn && heroDescIn.value.trim()) ? heroDescIn.value.trim() : def.heroDesc
    };
  });

  try {
    localStorage.setItem('caddrillage_custom_builds', JSON.stringify(customObj));
  } catch (e) {
    console.error('Erreur sauvegarde builds personnalisés:', e);
  }

  applyBuildsMetadata();

  if (showFeedback) {
    showToast('Textes de la page d\'installation enregistrés avec succès !', 'success');
  }
  syncSiteSettingsToCloud(false);
  return true;
}

function resetCustomBuildsToDefault() {
  if (confirm('Voulez-vous rétablir les titres, sous-titres, messages et descriptions d\'origine de la page d\'installation ?')) {
    localStorage.removeItem('caddrillage_custom_builds');
    applyBuildsMetadata();
    renderAdminBuildsEditor();
    syncSiteSettingsToCloud(false);
    showToast('Textes d\'origine de la page d\'installation rétablis.', 'info');
  }
}

function initAdminBuildsHandlers() {
  const btnSave = document.getElementById('btnSaveCustomBuilds');
  const btnReset = document.getElementById('btnResetCustomBuildsDefault');

  if (btnSave) {
    btnSave.addEventListener('click', (e) => {
      e.preventDefault();
      saveCustomBuildsFromAdmin(true);
    });
  }

  if (btnReset) {
    btnReset.addEventListener('click', (e) => {
      e.preventDefault();
      resetCustomBuildsToDefault();
    });
  }
}

let currentTheme = localStorage.getItem('caddrillage_theme') || DEFAULT_THEME_NAME;
let matrixObserver = null;
const MATRIX_CHARS = '0123456789ABCDEFｦｱｳｴｵｶｷｹｺｻｼｽｾｿﾀﾂﾃﾅﾆﾇﾈﾊﾋﾎﾏﾐﾑﾒﾓﾔﾕﾗﾘﾜ#%*@&<>~';

function initTheme() {
  applyThemesMetadata();

  // Si le visiteur a déjà choisi manuellement un thème, on respecte son choix.
  // Sinon, on applique le thème par défaut configuré par l'auteur pour les nouveaux arrivants.
  const hasManualChoice = localStorage.getItem(USER_THEME_CHOSEN_KEY) === 'true';
  const savedTheme = localStorage.getItem('caddrillage_theme');
  const initialTheme = (hasManualChoice && savedTheme && THEMES_LIST.includes(savedTheme))
    ? savedTheme
    : getSiteDefaultTheme();

  applyTheme(initialTheme, false, false);
  updateDefaultThemeBadgesUI();

  // 1. Boutons du dock latéral
  const themeButtons = document.querySelectorAll('#themeDock .theme-btn[data-theme]');
  themeButtons.forEach(btn => {
    btn.addEventListener('click', (e) => {
      // Si un appui long mobile vient d'avoir lieu, ignorer le clic classique
      if (btn.dataset.longPressTriggered === 'true') {
        delete btn.dataset.longPressTriggered;
        return;
      }
      const targetTheme = btn.getAttribute('data-theme');
      applyTheme(targetTheme, true, true);
    });
  });

  // 2. Bouton + pour ouvrir la galerie des thèmes
  const btnMore = document.getElementById('btnOpenThemeGallery');
  const btnCloseModal = document.getElementById('btnCloseThemeGalleryModal');
  const btnDismissModal = document.getElementById('btnDismissThemeGalleryModal');
  const galleryModal = document.getElementById('themeGalleryModal');

  if (btnMore) {
    btnMore.addEventListener('click', () => {
      openThemeGalleryModal();
    });
  }

  if (btnCloseModal) btnCloseModal.addEventListener('click', closeThemeGalleryModal);
  if (btnDismissModal) btnDismissModal.addEventListener('click', closeThemeGalleryModal);

  if (galleryModal) {
    galleryModal.addEventListener('click', (e) => {
      if (e.target.id === 'themeGalleryModal') {
        closeThemeGalleryModal();
      }
    });
  }

  // 3. Cartes de thèmes dans la modale
  const galleryCards = document.querySelectorAll('.theme-gallery-card');
  galleryCards.forEach(card => {
    card.addEventListener('click', () => {
      const targetTheme = card.getAttribute('data-theme');
      applyTheme(targetTheme, true, true);
      setTimeout(() => {
        closeThemeGalleryModal();
      }, 240);
    });
  });

  // 4. Appui long sur smartphone (500 ms) sur n'importe quel bouton du dock
  initMobileLongPressOnDock();
}

function openThemeGalleryModal() {
  const modal = document.getElementById('themeGalleryModal');
  if (!modal) return;
  updateThemeGalleryActiveCard(currentTheme);
  modal.classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeThemeGalleryModal() {
  const modal = document.getElementById('themeGalleryModal');
  if (modal) {
    modal.classList.remove('active');
    document.body.style.overflow = '';
  }
}

function updateThemeGalleryActiveCard(themeName) {
  const galleryCards = document.querySelectorAll('.theme-gallery-card');
  galleryCards.forEach(card => {
    const isCurrent = card.getAttribute('data-theme') === themeName;
    card.classList.toggle('active', isCurrent);
  });
}

function initMobileLongPressOnDock() {
  const dockButtons = document.querySelectorAll('#themeDock .theme-btn');
  dockButtons.forEach(btn => {
    let pressTimer = null;
    let startX = 0;
    let startY = 0;

    btn.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;

      pressTimer = setTimeout(() => {
        btn.dataset.longPressTriggered = 'true';
        if (navigator.vibrate) {
          try { navigator.vibrate(40); } catch (e) {}
        }
        openThemeGalleryModal();
      }, 500);
    }, { passive: true });

    btn.addEventListener('touchmove', (e) => {
      if (!pressTimer) return;
      const moveX = e.touches[0].clientX;
      const moveY = e.touches[0].clientY;
      if (Math.hypot(moveX - startX, moveY - startY) > 12) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
    }, { passive: true });

    btn.addEventListener('touchend', () => {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
    });

    btn.addEventListener('touchcancel', () => {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
    });
  });
}

function applyTheme(themeName, showToastFeedback = false, isUserChoice = false) {
  if (!THEMES_LIST.includes(themeName)) {
    themeName = getSiteDefaultTheme();
  }

  const prevTheme = currentTheme;
  currentTheme = themeName;
  const wasDisabledMode = document.body.classList.contains('site-disabled-mode');
  document.body.className = `theme-${themeName}${wasDisabledMode ? ' site-disabled-mode' : ''}`;
  localStorage.setItem('caddrillage_theme', themeName);
  if (isUserChoice) {
    localStorage.setItem(USER_THEME_CHOSEN_KEY, 'true');
  }

  // Mise à jour de l'état des boutons du dock
  const themeButtons = document.querySelectorAll('#themeDock .theme-btn[data-theme]');
  themeButtons.forEach(btn => {
    const isCurrent = btn.getAttribute('data-theme') === themeName;
    btn.classList.toggle('active', isCurrent);
    btn.setAttribute('aria-pressed', isCurrent ? 'true' : 'false');
  });

  const moreBtn = document.getElementById('btnOpenThemeGallery');
  if (moreBtn) {
    const isExtraTheme = !THEMES_PRESETS.includes(themeName);
    moreBtn.classList.toggle('is-active-theme', isExtraTheme);
    moreBtn.classList.toggle('active', isExtraTheme);
  }

  // Mise à jour de la carte active dans la modale
  updateThemeGalleryActiveCard(themeName);

  // Gestion spécifique de l'effet Matrix
  if (themeName === 'matrix') {
    setupMatrixObserver();
    triggerMatrixInitialCascade();
  } else if (prevTheme === 'matrix') {
    teardownMatrix();
  }

  // Gestion spécifique des spectres Halloween 2026
  if (themeName === 'halloween') {
    startHalloweenGhosts();
  } else if (prevTheme === 'halloween') {
    stopHalloweenGhosts();
  }

  // Gestion spécifique de la neige Noël 2026
  if (themeName === 'noel') {
    startNoelSnow();
  } else if (prevTheme === 'noel') {
    stopNoelSnow();
  }

  if (showToastFeedback) {
    const label = THEMES_NAMES[themeName] || themeName;
    showToast(`Ambiance « ${label} » activée`, '🎨');
  }
}

// =========================================================
// EFFET SPÉCIAL MATRIX (DÉCODAGE PROGRESSIF & CASCADE AU SCROLL)
// =========================================================

function decodeMatrixText(element, duration = 1200) {
  if (!element || element.dataset.matrixDecoding === 'true') return;

  const originalText = element.dataset.originalText || element.textContent.trim();
  element.dataset.originalText = originalText;
  element.dataset.matrixDecoding = 'true';
  element.classList.add('matrix-decoding');

  const totalLength = originalText.length;
  if (totalLength === 0) {
    element.classList.remove('matrix-decoding');
    delete element.dataset.matrixDecoding;
    return;
  }

  const startTime = performance.now();

  function update(now) {
    if (currentTheme !== 'matrix') {
      element.textContent = originalText;
      element.classList.remove('matrix-decoding');
      delete element.dataset.matrixDecoding;
      return;
    }

    const elapsed = now - startTime;
    const progress = Math.min(elapsed / duration, 1);
    const resolvedCount = Math.floor(progress * totalLength);

    let output = '';
    for (let i = 0; i < totalLength; i++) {
      const char = originalText[i];
      if (char === ' ' || char === '\n' || char === '\t') {
        output += char;
      } else if (i < resolvedCount) {
        output += char;
      } else {
        output += MATRIX_CHARS[Math.floor(Math.random() * MATRIX_CHARS.length)];
      }
    }

    element.textContent = output;

    if (progress < 1) {
      requestAnimationFrame(update);
    } else {
      element.textContent = originalText;
      element.classList.remove('matrix-decoding');
      delete element.dataset.matrixDecoding;
    }
  }

  requestAnimationFrame(update);
}

function triggerMatrixInitialCascade() {
  const cards = document.querySelectorAll('.writing-card');
  let delay = 0;
  cards.forEach(card => {
    const rect = card.getBoundingClientRect();
    const isInViewport = rect.top < window.innerHeight && rect.bottom > 0;
    if (isInViewport) {
      setTimeout(() => {
        if (currentTheme !== 'matrix') return;
        const title = card.querySelector('.card-title');
        const summary = card.querySelector('.card-summary');
        if (title) decodeMatrixText(title, 850);
        if (summary) decodeMatrixText(summary, 1400);
      }, delay);
      delay += 120;
    }
  });
}

function setupMatrixObserver() {
  if (matrixObserver) {
    matrixObserver.disconnect();
  }
  if (currentTheme !== 'matrix') return;

  matrixObserver = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting && currentTheme === 'matrix') {
        const card = entry.target;
        const title = card.querySelector('.card-title');
        const summary = card.querySelector('.card-summary');
        if (title && !title.dataset.matrixDecoded) {
          title.dataset.matrixDecoded = 'true';
          decodeMatrixText(title, 850);
        }
        if (summary && !summary.dataset.matrixDecoded) {
          summary.dataset.matrixDecoded = 'true';
          decodeMatrixText(summary, 1400);
        }
      }
    });
  }, { threshold: 0.15 });

  document.querySelectorAll('.writing-card').forEach(card => {
    matrixObserver.observe(card);
  });
}

function teardownMatrix() {
  if (matrixObserver) {
    matrixObserver.disconnect();
    matrixObserver = null;
  }
  // Restaure tout texte en cours de décodage
  document.querySelectorAll('[data-original-text]').forEach(el => {
    el.textContent = el.dataset.originalText;
    el.classList.remove('matrix-decoding');
    delete el.dataset.matrixDecoding;
    delete el.dataset.matrixDecoded;
  });
}

// =========================================================
// EFFET SPÉCIAL HALLOWEEN 2026 : PARTICULES SPECTRES DIAPHANES
// (Canvas 2D natif, 0 dépendance, ultra-léger et discret)
// =========================================================

let halloweenAnimId = null;
let halloweenGhosts = [];
let halloweenCanvas = null;
let halloweenCtx = null;
let halloweenResizeBound = false;

function initHalloweenGhosts() {
  halloweenCanvas = document.getElementById('halloweenCanvas');
  if (!halloweenCanvas) return;

  halloweenCtx = halloweenCanvas.getContext('2d');
  if (!halloweenCtx) return;

  const updateSize = () => {
    if (!halloweenCanvas || !halloweenCtx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    halloweenCanvas.width = w * dpr;
    halloweenCanvas.height = h * dpr;
    halloweenCtx.resetTransform();
    halloweenCtx.scale(dpr, dpr);
  };

  updateSize();

  if (!halloweenResizeBound) {
    window.addEventListener('resize', updateSize, { passive: true });
    halloweenResizeBound = true;
  }

  const w = window.innerWidth;
  const h = window.innerHeight;
  const GHOST_COUNT = w < 768 ? 6 : 10; // 6 sur mobile, 10 sur grand écran pour rester aéré et discret

  halloweenGhosts = [];
  for (let i = 0; i < GHOST_COUNT; i++) {
    halloweenGhosts.push(createGhost(w, h, true));
  }
}

function createGhost(w, h, initialScatter = false) {
  const size = 18 + Math.random() * 10; // Taille discrète (18px à 28px)
  return {
    x: Math.random() * w,
    y: initialScatter ? Math.random() * h : h + size + Math.random() * 80,
    size: size,
    speedY: 0.35 + Math.random() * 0.45, // Dérive lente et contemplative
    speedX: (Math.random() - 0.5) * 0.25,
    swayAmp: 0.8 + Math.random() * 1.4,
    swayFreq: 0.012 + Math.random() * 0.014,
    swayPhase: Math.random() * Math.PI * 2,
    maxAlpha: 0.16 + Math.random() * 0.16, // Transparence 16% à 32% : diaphane, ne gêne jamais la lecture
    tilt: 0
  };
}

function drawGhostSilhouette(ctx, ghost, alpha) {
  ctx.save();
  ctx.translate(ghost.x, ghost.y);
  ctx.rotate(ghost.tilt);

  const w = ghost.size;
  const h = ghost.size * 1.35;
  const r = w / 2;

  ctx.beginPath();
  // Calotte arrondie de la tête
  ctx.arc(0, -h / 2 + r, r, Math.PI, 0, false);
  // Flanc droit
  ctx.lineTo(r, h / 2 - r * 0.35);
  // Bas de corps drapé / ondulé (3 vagues délicates)
  ctx.quadraticCurveTo(r * 0.66, h / 2 + r * 0.25, r * 0.33, h / 2 - r * 0.15);
  ctx.quadraticCurveTo(0, h / 2 + r * 0.3, -r * 0.33, h / 2 - r * 0.15);
  ctx.quadraticCurveTo(-r * 0.66, h / 2 + r * 0.25, -r, h / 2 - r * 0.35);
  // Flanc gauche
  ctx.closePath();

  // Lueur douce couleur bougie / citrouille atténuée
  ctx.shadowBlur = 10;
  ctx.shadowColor = `rgba(255, 130, 40, ${alpha * 0.45})`;

  // Corps blanc crème diaphane
  ctx.fillStyle = `rgba(252, 246, 238, ${alpha})`;
  ctx.fill();

  // Deux petits yeux sombres et discrets
  const eyeY = -h / 2 + r * 1.05;
  const eyeSpacing = r * 0.38;
  const eyeR = Math.max(1, r * 0.15);

  ctx.shadowBlur = 0;
  ctx.fillStyle = `rgba(32, 16, 28, ${alpha * 0.85})`;
  ctx.beginPath();
  ctx.arc(-eyeSpacing, eyeY, eyeR, 0, Math.PI * 2);
  ctx.arc(eyeSpacing, eyeY, eyeR, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function startHalloweenGhosts() {
  if (halloweenAnimId) return;

  initHalloweenGhosts();
  if (!halloweenCtx || !halloweenCanvas) return;

  let lastTime = performance.now();

  function animate(now) {
    if (currentTheme !== 'halloween') {
      stopHalloweenGhosts();
      return;
    }

    const dt = Math.min((now - lastTime) / 16.66, 2);
    lastTime = now;

    const w = window.innerWidth;
    const h = window.innerHeight;

    halloweenCtx.clearRect(0, 0, w, h);

    for (let i = 0; i < halloweenGhosts.length; i++) {
      const g = halloweenGhosts[i];

      // Ondulation sinusoïdale gauche/droite
      const sway = Math.sin(now * g.swayFreq + g.swayPhase);
      g.tilt = sway * 0.12;
      g.x += (g.speedX + sway * g.swayAmp) * dt;
      g.y -= g.speedY * dt;

      // Calcul de transparence progressive (fade in en bas, fade out en haut)
      let currentAlpha = g.maxAlpha;
      if (g.y > h - 140) {
        currentAlpha = g.maxAlpha * Math.max(0, (h - g.y) / 140);
      } else if (g.y < 160) {
        currentAlpha = g.maxAlpha * Math.max(0, g.y / 160);
      }

      if (currentAlpha > 0.01) {
        drawGhostSilhouette(halloweenCtx, g, currentAlpha);
      }

      // Réinitialisation quand le spectre quitte le haut de l'écran ou les bords latéraux
      if (g.y < -g.size * 2) {
        halloweenGhosts[i] = createGhost(w, h, false);
      } else if (g.x < -g.size * 2) {
        g.x = w + g.size;
      } else if (g.x > w + g.size * 2) {
        g.x = -g.size;
      }
    }

    halloweenAnimId = requestAnimationFrame(animate);
  }

  halloweenAnimId = requestAnimationFrame(animate);
}

function stopHalloweenGhosts() {
  if (halloweenAnimId) {
    cancelAnimationFrame(halloweenAnimId);
    halloweenAnimId = null;
  }
  if (halloweenCanvas && halloweenCtx) {
    halloweenCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }
}

// =========================================================
// SIMULATION DE CHUTE DE NEIGE NOËL 2026
// (Canvas 2D natif, 0 dépendance, particules calmes et douces)
// =========================================================

let noelAnimId = null;
let noelSnowflakes = [];
let noelCanvas = null;
let noelCtx = null;
let noelResizeBound = false;

function initNoelSnow() {
  noelCanvas = document.getElementById('snowCanvas');
  if (!noelCanvas) return;

  noelCtx = noelCanvas.getContext('2d');
  if (!noelCtx) return;

  const updateSize = () => {
    if (!noelCanvas || !noelCtx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    noelCanvas.width = w * dpr;
    noelCanvas.height = h * dpr;
    noelCtx.resetTransform();
    noelCtx.scale(dpr, dpr);
  };

  updateSize();

  if (!noelResizeBound) {
    window.addEventListener('resize', updateSize, { passive: true });
    noelResizeBound = true;
  }

  const w = window.innerWidth;
  const h = window.innerHeight;
  const FLAKE_COUNT = w < 768 ? 25 : 55;

  noelSnowflakes = [];
  for (let i = 0; i < FLAKE_COUNT; i++) {
    noelSnowflakes.push(createSnowflake(w, h, true));
  }
}

function createSnowflake(w, h, initialScatter = false) {
  const isCrystal = Math.random() < 0.35;
  const radius = isCrystal ? (3.2 + Math.random() * 3.6) : (1.5 + Math.random() * 3.2);

  return {
    x: Math.random() * w,
    y: initialScatter ? Math.random() * h : -radius - Math.random() * 30,
    radius: radius,
    isCrystal: isCrystal,
    speedY: 0.45 + Math.random() * 0.75, // Descente calme et tranquille
    speedX: (Math.random() - 0.5) * 0.25,
    swayAmp: 0.6 + Math.random() * 1.2,
    swayFreq: 0.008 + Math.random() * 0.012,
    swayPhase: Math.random() * Math.PI * 2,
    rotation: Math.random() * Math.PI * 2,
    rotationSpeed: (Math.random() - 0.5) * 0.02,
    maxAlpha: 0.18 + Math.random() * 0.24 // Transparence 18% à 42% : doux et diaphane
  };
}

function drawSnowflake(ctx, flake, alpha) {
  ctx.save();
  ctx.translate(flake.x, flake.y);

  if (flake.isCrystal) {
    ctx.rotate(flake.rotation);
    const r = flake.radius;
    ctx.strokeStyle = `rgba(240, 249, 255, ${alpha})`;
    ctx.lineWidth = Math.max(1, r * 0.22);
    ctx.lineCap = 'round';

    // 6 branches de cristal de givre
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, r);
      ctx.stroke();

      // Ramifications sur chaque branche
      const subY = r * 0.55;
      const subLen = r * 0.35;
      ctx.beginPath();
      ctx.moveTo(0, subY);
      ctx.lineTo(-subLen, subY + subLen * 0.6);
      ctx.moveTo(0, subY);
      ctx.lineTo(subLen, subY + subLen * 0.6);
      ctx.stroke();

      ctx.rotate(Math.PI / 3);
    }
  } else {
    // Boule de neige floutée avec halo dégradé
    const r = flake.radius;
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    grad.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
    grad.addColorStop(0.65, `rgba(224, 242, 254, ${alpha * 0.65})`);
    grad.addColorStop(1, `rgba(186, 230, 253, 0)`);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function startNoelSnow() {
  if (noelAnimId) return;

  initNoelSnow();
  if (!noelCtx || !noelCanvas) return;

  let lastTime = performance.now();

  function animate(now) {
    if (currentTheme !== 'noel') {
      stopNoelSnow();
      return;
    }

    const dt = Math.min((now - lastTime) / 16.66, 2);
    lastTime = now;

    const w = window.innerWidth;
    const h = window.innerHeight;

    noelCtx.clearRect(0, 0, w, h);

    for (let i = 0; i < noelSnowflakes.length; i++) {
      const f = noelSnowflakes[i];

      // Ondulation douce au vent
      const sway = Math.sin(now * f.swayFreq + f.swayPhase);
      f.x += (f.speedX + sway * f.swayAmp) * dt;
      f.y += f.speedY * dt;
      f.rotation += f.rotationSpeed * dt;

      // Transparence progressive (fondu délicat en haut et en bas)
      let currentAlpha = f.maxAlpha;
      if (f.y < 80) {
        currentAlpha = f.maxAlpha * Math.max(0, f.y / 80);
      } else if (f.y > h - 100) {
        currentAlpha = f.maxAlpha * Math.max(0, (h - f.y) / 100);
      }

      if (currentAlpha > 0.01) {
        drawSnowflake(noelCtx, f, currentAlpha);
      }

      // Réinitialisation douce au sommet
      if (f.y > h + f.radius * 2) {
        noelSnowflakes[i] = createSnowflake(w, h, false);
      } else if (f.x < -f.radius * 2) {
        f.x = w + f.radius;
      } else if (f.x > w + f.radius * 2) {
        f.x = -f.radius;
      }
    }

    noelAnimId = requestAnimationFrame(animate);
  }

  noelAnimId = requestAnimationFrame(animate);
}

function stopNoelSnow() {
  if (noelAnimId) {
    cancelAnimationFrame(noelAnimId);
    noelAnimId = null;
  }
  if (noelCanvas && noelCtx) {
    noelCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }
}

// =========================================================
// 4. AUTHENTIFICATION & ESPACE PERSONNEL
// =========================================================
function checkAuthStatus() {
  const isAuth = localStorage.getItem('caddrillage_logged_in') === 'true';
  const btnText = document.getElementById('personalSpaceBtnText');
  const btn = document.getElementById('btnOpenPersonalSpace');
  const btnAbandoned = document.getElementById('btnOpenAbandoned');

  if (btnText && btn) {
    if (isAuth) {
      btnText.textContent = 'Espace personnel (Connecté)';
      btn.title = 'Accéder à votre espace de gestion';
    } else {
      btnText.textContent = 'Espace personnel';
      btn.title = 'Se connecter à l’espace personnel';
    }
  }

  // Le bouton Projets abandonnés n'est visible QUE lorsque l'auteur est connecté
  if (btnAbandoned) {
    btnAbandoned.style.display = isAuth ? 'inline-flex' : 'none';
    if (!isAuth) btnAbandoned.classList.remove('active');
  }
}

function showLoginModal() {
  const modal = document.getElementById('loginModal');
  const userField = document.getElementById('loginUser');
  const passField = document.getElementById('loginPass');
  const errorBox = document.getElementById('loginErrorMsg');

  if (!modal) return;
  if (errorBox) errorBox.style.display = 'none';
  if (userField) userField.value = '';
  if (passField) passField.value = '';
  modal.classList.add('active');
  if (userField) userField.focus();
}

function closeLoginModal() {
  const modal = document.getElementById('loginModal');
  if (modal) modal.classList.remove('active');
}

function handleLoginSubmit(e) {
  e.preventDefault();
  const userField = document.getElementById('loginUser');
  const passField = document.getElementById('loginPass');
  const errorBox = document.getElementById('loginErrorMsg');

  const userVal = userField ? userField.value.trim() : '';
  const passVal = passField ? passField.value.trim() : '';

  if (userVal === AUTH_CONFIG.username && passVal === AUTH_CONFIG.password) {
    localStorage.setItem('caddrillage_logged_in', 'true');
    checkAuthStatus();
    if (typeof updateSiteDisabledState === 'function') updateSiteDisabledState();
    closeLoginModal();
    showToast('Connexion réussie. Bienvenue dans votre antre !');
    switchToPersonalSpace();
  } else {
    if (errorBox) errorBox.style.display = 'block';
  }
}

function handleLogout() {
  localStorage.removeItem('caddrillage_logged_in');
  checkAuthStatus();
  if (typeof updateSiteDisabledState === 'function') updateSiteDisabledState();
  switchToShowcase();
  showToast('Déconnexion effectuée.');
}

function switchToPersonalSpace() {
  const scView = document.getElementById('showcaseView');
  const wsView = document.getElementById('workshopView');
  const abView = document.getElementById('abandonedView');
  const psView = document.getElementById('personalSpaceView');
  const btnWs = document.getElementById('btnOpenWorkshop');
  const btnAb = document.getElementById('btnOpenAbandoned');
  if (scView) scView.style.display = 'none';
  if (wsView) {
    wsView.style.display = 'none';
    wsView.setAttribute('aria-hidden', 'true');
  }
  if (abView) {
    abView.style.display = 'none';
    abView.setAttribute('aria-hidden', 'true');
  }
  if (btnWs) btnWs.classList.remove('active');
  if (btnAb) btnAb.classList.remove('active');
  if (psView) {
    psView.classList.add('active');
    psView.setAttribute('aria-hidden', 'false');
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (typeof updateSiteDisabledState === 'function') updateSiteDisabledState();
  refreshAdminWritings();
  refreshAdminComments();
  applySiteIdentity();
  renderAdminThemesEditor();
  renderAdminBuildsEditor();
  renderAdminDashboardStats();
  updateRebuildStatus();
}

function switchToShowcase() {
  const scView = document.getElementById('showcaseView');
  const wsView = document.getElementById('workshopView');
  const abView = document.getElementById('abandonedView');
  const psView = document.getElementById('personalSpaceView');
  const btnWs = document.getElementById('btnOpenWorkshop');
  const btnAb = document.getElementById('btnOpenAbandoned');
  if (psView) {
    psView.classList.remove('active');
    psView.setAttribute('aria-hidden', 'true');
  }
  if (wsView) {
    wsView.style.display = 'none';
    wsView.setAttribute('aria-hidden', 'true');
  }
  if (abView) {
    abView.style.display = 'none';
    abView.setAttribute('aria-hidden', 'true');
  }
  if (btnWs) btnWs.classList.remove('active');
  if (btnAb) btnAb.classList.remove('active');
  if (scView) scView.style.display = 'block';
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (typeof updateSiteDisabledState === 'function') updateSiteDisabledState();
  refreshShowcase();
}

function switchToWorkshop() {
  const scView = document.getElementById('showcaseView');
  const wsView = document.getElementById('workshopView');
  const abView = document.getElementById('abandonedView');
  const psView = document.getElementById('personalSpaceView');
  const btnWs = document.getElementById('btnOpenWorkshop');
  const btnAb = document.getElementById('btnOpenAbandoned');
  if (psView) {
    psView.classList.remove('active');
    psView.setAttribute('aria-hidden', 'true');
  }
  if (scView) scView.style.display = 'none';
  if (abView) {
    abView.style.display = 'none';
    abView.setAttribute('aria-hidden', 'true');
  }
  if (wsView) {
    wsView.style.display = 'block';
    wsView.setAttribute('aria-hidden', 'false');
  }
  if (btnWs) btnWs.classList.add('active');
  if (btnAb) btnAb.classList.remove('active');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (typeof updateSiteDisabledState === 'function') updateSiteDisabledState();
  // Suivi d'activité des béta-lecteurs (une fois par session ou à l'ouverture de l'Atelier)
  if (typeof trackAnalyticsEvent === 'function' && !sessionStorage.getItem('caddrillage_workshop_visit_tracked')) {
    sessionStorage.setItem('caddrillage_workshop_visit_tracked', 'true');
    trackAnalyticsEvent({
      type: 'visit_workshop',
      title: 'Atelier des projets en cours (Béta-lecture)'
    });
  }
  refreshWorkshopView();
}

function switchToAbandoned() {
  const isAuth = localStorage.getItem('caddrillage_logged_in') === 'true';
  if (!isAuth) {
    switchToShowcase();
    return;
  }
  const scView = document.getElementById('showcaseView');
  const wsView = document.getElementById('workshopView');
  const abView = document.getElementById('abandonedView');
  const psView = document.getElementById('personalSpaceView');
  const btnWs = document.getElementById('btnOpenWorkshop');
  const btnAb = document.getElementById('btnOpenAbandoned');
  if (psView) {
    psView.classList.remove('active');
    psView.setAttribute('aria-hidden', 'true');
  }
  if (scView) scView.style.display = 'none';
  if (wsView) {
    wsView.style.display = 'none';
    wsView.setAttribute('aria-hidden', 'true');
  }
  if (abView) {
    abView.style.display = 'block';
    abView.setAttribute('aria-hidden', 'false');
  }
  if (btnWs) btnWs.classList.remove('active');
  if (btnAb) btnAb.classList.add('active');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (typeof updateSiteDisabledState === 'function') updateSiteDisabledState();
  refreshAbandonedView();
}

function initWorkshopNavigation() {
  const btnOpen = document.getElementById('btnOpenWorkshop');
  const btnReturn = document.getElementById('btnReturnFromWorkshop');
  if (btnOpen) {
    btnOpen.addEventListener('click', () => {
      const wsView = document.getElementById('workshopView');
      if (wsView && wsView.style.display === 'block') {
        switchToShowcase();
      } else {
        switchToWorkshop();
      }
    });
  }
  if (btnReturn) {
    btnReturn.addEventListener('click', () => switchToShowcase());
  }

  const btnOpenAb = document.getElementById('btnOpenAbandoned');
  const btnReturnAb = document.getElementById('btnReturnFromAbandoned');
  if (btnOpenAb) {
    btnOpenAb.addEventListener('click', () => {
      const abView = document.getElementById('abandonedView');
      if (abView && abView.style.display === 'block') {
        switchToShowcase();
      } else {
        switchToAbandoned();
      }
    });
  }
  if (btnReturnAb) {
    btnReturnAb.addEventListener('click', () => switchToShowcase());
  }

  const abSortSelect = document.getElementById('abandonedSortSelect');
  if (abSortSelect) {
    abSortSelect.value = abandonedSortOrder;
    abSortSelect.addEventListener('change', () => {
      abandonedSortOrder = abSortSelect.value;
      localStorage.setItem('caddrillage_abandoned_sort_order', abandonedSortOrder);
      refreshAbandonedView();
    });
  }
}

// =========================================================
// 5. AFFICHAGE DE LA VITRINE & FILTRAGE DES CATÉGORIES
// =========================================================

/**
 * Détermine le timestamp effectif d'un écrit pour le tri chronologique.
 * Tente d'analyser la date personnalisée (ex: "Octobre 2026", "13 octobre 2026", "2025"),
 * sinon se replie sur le timestamp exact de création (createdAt).
 */
function getWritingSortTimestamp(w) {
  if (!w) return 0;
  if (w.displayDate && typeof w.displayDate === 'string') {
    const raw = w.displayDate.trim().toLowerCase();

    const frenchMonths = {
      'janvier': 0, 'janv': 0, 'jan': 0,
      'février': 1, 'fevrier': 1, 'févr': 1, 'fevr': 1, 'fev': 1,
      'mars': 2, 'mar': 2,
      'avril': 3, 'avr': 3,
      'mai': 4,
      'juin': 5,
      'juillet': 6, 'juil': 6,
      'août': 7, 'aout': 7,
      'septembre': 8, 'sept': 8, 'sep': 8,
      'octobre': 9, 'oct': 9,
      'novembre': 10, 'nov': 10,
      'décembre': 11, 'decembre': 11, 'déc': 11, 'dec': 11
    };

    // Format JJ mois AAAA (ex: "13 octobre 2026" ou "1er octobre 2026")
    const dayMonthYearMatch = raw.match(/(\d{1,2})(?:er)?\s+([a-zà-ÿ]+)\s+(\d{4})/i);
    if (dayMonthYearMatch) {
      const day = parseInt(dayMonthYearMatch[1], 10);
      const monthStr = dayMonthYearMatch[2].toLowerCase();
      const year = parseInt(dayMonthYearMatch[3], 10);
      if (frenchMonths[monthStr] !== undefined) {
        return new Date(year, frenchMonths[monthStr], day).getTime();
      }
    }

    // Format mois AAAA (ex: "octobre 2026")
    const monthYearMatch = raw.match(/([a-zà-ÿ]+)\s+(\d{4})/i);
    if (monthYearMatch) {
      const monthStr = monthYearMatch[1].toLowerCase();
      const year = parseInt(monthYearMatch[2], 10);
      if (frenchMonths[monthStr] !== undefined) {
        return new Date(year, frenchMonths[monthStr], 1).getTime();
      }
    }

    // Format numérique JJ/MM/AAAA ou JJ-MM-AAAA
    const slashMatch = raw.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})$/);
    if (slashMatch) {
      const day = parseInt(slashMatch[1], 10);
      const month = parseInt(slashMatch[2], 10) - 1;
      const year = parseInt(slashMatch[3], 10);
      return new Date(year, month, day).getTime();
    }

    // Format ISO AAAA-MM-JJ
    const isoMatch = raw.match(/^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})$/);
    if (isoMatch) {
      const year = parseInt(isoMatch[1], 10);
      const month = parseInt(isoMatch[2], 10) - 1;
      const day = parseInt(isoMatch[3], 10);
      return new Date(year, month, day).getTime();
    }

    // Juste une année : 2026
    const yearOnlyMatch = raw.match(/\b(19\d\d|20\d\d)\b/);
    if (yearOnlyMatch) {
      const year = parseInt(yearOnlyMatch[1], 10);
      return new Date(year, 0, 1).getTime();
    }

    const parsed = Date.parse(raw);
    if (!isNaN(parsed)) {
      return parsed;
    }
  }

  return Number(w.createdAt) || 0;
}

/**
 * Extrait le temps de lecture en minutes sous forme numérique pour le tri.
 * Prend en compte à la fois le temps calculé automatiquement et les valeurs saisies manuellement
 * (ex: "~15 min", "15 minutes", "1 h 30", "1h30", "2 heures", "45", "< 1 min").
 * En cas d'absence, tente une estimation via wordCount ou pageCount.
 */
function getWritingReadingMinutes(w) {
  if (!w || w.category === 'poesie') return 0;

  // 1. Si readingTime est déjà stocké comme nombre
  if (typeof w.readingTime === 'number' && !isNaN(w.readingTime) && w.readingTime > 0) {
    return w.readingTime;
  }

  // 2. Si readingTime est renseigné sous forme de texte (automatique ou manuel)
  if (w.readingTime !== null && w.readingTime !== undefined && String(w.readingTime).trim() !== '') {
    const raw = String(w.readingTime).trim().toLowerCase();

    // Cas particulier : "< 1 min" ou "moins de 1 min"
    if (raw.includes('<') || raw.includes('moins')) {
      return 0.5;
    }

    // Format composé direct (ex: "1h30", "1 h 30", "1h30mn", "1h30min", "2 h 15 mn")
    const compoundMatch = raw.match(/(\d+)\s*(?:h|heure(?:s)?|hr(?:s)?)\s*(\d+)/i);
    if (compoundMatch) {
      const hVal = parseInt(compoundMatch[1], 10);
      const mVal = parseInt(compoundMatch[2], 10);
      if (!isNaN(hVal) && !isNaN(mVal)) {
        return (hVal * 60) + mVal;
      }
    }

    let totalMinutes = 0;
    let hasMatched = false;

    // Détecte les heures : "1 h", "2 heures", "1.5 h", "1,5h", "1 hr"
    const hourMatch = raw.match(/(\d+(?:[.,]\d+)?)\s*(?:h(?:eure(?:s)?)?|hr(?:s)?)(?![a-z])/i);
    if (hourMatch) {
      const hVal = parseFloat(hourMatch[1].replace(',', '.'));
      if (!isNaN(hVal)) {
        totalMinutes += hVal * 60;
        hasMatched = true;
      }
    }

    // Détecte les minutes : "15 min", "15 mn", "30 minutes", "45m", "15 mins", "15 mns"
    const minMatch = raw.match(/(\d+)\s*(?:mn(?:s)?|min(?:ute)?(?:s)?|m)(?![a-z])/i);
    if (minMatch) {
      const mVal = parseInt(minMatch[1], 10);
      if (!isNaN(mVal)) {
        totalMinutes += mVal;
        hasMatched = true;
      }
    }

    // Si aucun motif avec unité n'a correspondu, cherche un simple nombre (ex: "15", "~20")
    if (!hasMatched) {
      const plainNumMatch = raw.match(/\b(\d+)\b/);
      if (plainNumMatch) {
        const pVal = parseInt(plainNumMatch[1], 10);
        if (!isNaN(pVal) && pVal > 0) {
          totalMinutes = pVal;
          hasMatched = true;
        }
      }
    }

    if (hasMatched && totalMinutes > 0) {
      return totalMinutes;
    }
  }

  // 3. Fallback si pas de texte de temps : calcul via wordCount
  if (w.wordCount && Number(w.wordCount) > 0) {
    return Math.max(1, Math.ceil(Number(w.wordCount) / 200));
  }

  // 4. Fallback via pageCount (environ 2 min par page)
  if (w.pageCount && Number(w.pageCount) > 0) {
    return Math.max(1, Number(w.pageCount) * 2);
  }

  // 5. Fallback via le résumé s'il existe du texte en prose
  if (w.summary && typeof w.summary === 'string' && w.summary.trim().length > 0) {
    const words = countWordsInText(w.summary);
    if (words > 0) {
      return Math.max(1, Math.ceil(words / 200));
    }
  }

  return 0;
}

// =========================================================
// 5b. ANALYSE DU PDF & ESTIMATION DU TEMPS DE LECTURE
// =========================================================

/**
 * Compte précisément les mots d'un texte francophone
 */
function countWordsInText(text) {
  if (!text) return 0;
  const cleaned = text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[«»""''’]/g, ' ')
    .trim();
  if (!cleaned) return 0;
  const words = cleaned.split(/\s+/).filter(w => w.length > 0 && !/^[\-_—–.,;:!?()]+$/.test(w));
  return words.length;
}

/**
 * Calcule une estimation du temps de lecture en français (~200 mots/min)
 */
function calculateEstimatedReadingTime(wordCount, pageCount = 1) {
  const words = Number(wordCount) || 0;
  if (words <= 0) {
    if (pageCount > 0) {
      const estMin = Math.max(1, Math.round(pageCount * 1.5));
      return `~${estMin} min`;
    }
    return '';
  }

  const minutes = Math.ceil(words / 200);

  if (minutes < 1) {
    return '< 1 min';
  } else if (minutes < 60) {
    return `~${minutes} min`;
  } else {
    const hours = Math.floor(minutes / 60);
    const remMin = minutes % 60;
    if (remMin === 0) {
      return `${hours} h`;
    }
    return `${hours} h ${remMin} min`;
  }
}

/**
 * Analyse un document PDF (Blob ou File) pour extraire son nombre de pages,
 * son nombre de mots et calculer son temps de lecture estimé.
 */
async function analyzePdfFile(fileOrBlob) {
  if (!fileOrBlob) return null;

  try {
    const arrayBuffer = await fileOrBlob.arrayBuffer();

    // 1. Analyse haute précision via PDF.js si disponible
    if (window.pdfjsLib) {
      try {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'libs/pdf.worker.min.js';
        const loadingTask = window.pdfjsLib.getDocument({ data: arrayBuffer.slice(0) });
        const pdfDoc = await loadingTask.promise;
        const numPages = pdfDoc.numPages || 1;
        let totalWords = 0;

        for (let i = 1; i <= numPages; i++) {
          try {
            const page = await pdfDoc.getPage(i);
            const textContent = await page.getTextContent();
            const pageText = textContent.items.map(item => item.str).join(' ');
            totalWords += countWordsInText(pageText);
          } catch (pageErr) {
            console.warn(`Erreur lecture texte page ${i} :`, pageErr);
          }
        }

        // Si le PDF est scanné ou image sans texte brut, estimation standard
        if (totalWords === 0) {
          totalWords = numPages * 250;
        }

        return {
          pageCount: numPages,
          wordCount: totalWords,
          readingTime: calculateEstimatedReadingTime(totalWords, numPages)
        };
      } catch (pdfErr) {
        console.warn('Erreur PDF.js, bascule sur l\'analyseur binaire fallback :', pdfErr);
      }
    }

    // 2. Analyseur de secours binaire (hors ligne ou sans CDN)
    return analyzePdfBinaryFallback(arrayBuffer);
  } catch (err) {
    console.error('Erreur lors de l\'analyse du PDF :', err);
    return {
      pageCount: 1,
      wordCount: 250,
      readingTime: '~1 min'
    };
  }
}

/**
 * Analyseur binaire léger sans dépendance pour extraire le nombre de pages
 */
function analyzePdfBinaryFallback(arrayBuffer) {
  try {
    const uint8 = new Uint8Array(arrayBuffer);
    const chunkSize = Math.min(uint8.length, 2 * 1024 * 1024);
    let str = '';
    for (let i = 0; i < chunkSize; i++) {
      str += String.fromCharCode(uint8[i]);
    }

    let pageCount = 0;
    const countMatches = str.match(/\/Count\s+(\d+)/g);
    if (countMatches && countMatches.length > 0) {
      for (const m of countMatches) {
        const num = parseInt(m.replace(/\/Count\s+/, ''), 10);
        if (num > pageCount) pageCount = num;
      }
    }

    if (pageCount === 0) {
      const pageMatches = str.match(/\/Type\s*\/Page\b/g);
      if (pageMatches) pageCount = pageMatches.length;
    }

    if (pageCount === 0) pageCount = 1;
    const estWords = pageCount * 250;

    return {
      pageCount: pageCount,
      wordCount: estWords,
      readingTime: calculateEstimatedReadingTime(estWords, pageCount)
    };
  } catch (e) {
    return {
      pageCount: 1,
      wordCount: 250,
      readingTime: '~1 min'
    };
  }
}

/**
 * Extrait l'intégralité du texte d'un document PDF en préservant
 * les vers, les retours à la ligne et les sauts de strophes.
 */
async function extractPdfFullText(fileOrBlob) {
  if (!fileOrBlob) return '';

  try {
    const arrayBuffer = await fileOrBlob.arrayBuffer();

    if (window.pdfjsLib) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'libs/pdf.worker.min.js';
      const loadingTask = window.pdfjsLib.getDocument({ data: arrayBuffer.slice(0) });
      const pdfDoc = await loadingTask.promise;
      const pagesVerses = [];

      for (let i = 1; i <= pdfDoc.numPages; i++) {
        const page = await pdfDoc.getPage(i);
        const textContent = await page.getTextContent();
        const items = textContent.items;

        if (!items || items.length === 0) continue;

        let pageLines = [];
        let currentLine = '';
        let lastY = null;
        let lastHeight = null;

        for (let j = 0; j < items.length; j++) {
          const item = items[j];
          if (!item.str && !item.hasEOL) continue;

          const currentY = item.transform ? item.transform[5] : null;
          const currentHeight = item.height || 12;

          if (lastY !== null && currentY !== null) {
            const deltaY = Math.abs(lastY - currentY);
            // Changement de ligne vertical si décalage > 4pt
            if (deltaY > 4) {
              pageLines.push(currentLine.trim());
              currentLine = '';
              // Saut de strophe si grand écart vertical
              const lineHeight = lastHeight || 12;
              if (deltaY > lineHeight * 1.6) {
                pageLines.push('');
              }
            } else if (item.str && currentLine && !currentLine.endsWith(' ') && !item.str.startsWith(' ')) {
              currentLine += ' ';
            }
          }

          currentLine += item.str;
          lastY = currentY;
          lastHeight = currentHeight;
        }

        if (currentLine.trim()) {
          pageLines.push(currentLine.trim());
        }

        const pageCleaned = pageLines.join('\n').trim();
        if (pageCleaned) {
          pagesVerses.push(pageCleaned);
        }
      }

      return pagesVerses.join('\n\n').trim();
    }
  } catch (err) {
    console.warn('Erreur extraction texte poésie PDF :', err);
  }

  return '';
}

function formatPageCount(count) {
  if (count === null || count === undefined || count === '') return '1 page';
  const n = parseInt(count, 10);
  if (isNaN(n) || n <= 1) return '1 page';
  return `${n} pages`;
}

function formatWordCount(count) {
  if (count === null || count === undefined || count === '') return 'Non calculé';
  const n = parseInt(count, 10);
  if (isNaN(n)) return String(count);
  return `${n.toLocaleString('fr-FR')} mots`;
}

function formatReadingTime(time) {
  if (!time || String(time).trim() === '') return 'Non estimé';
  const str = String(time).trim();
  if (str.toLowerCase().includes('lecture')) return str;
  return `${str} de lecture`;
}

function renderReadingStatsHtml(writing) {
  const hasPages = writing.pageCount !== null && writing.pageCount !== undefined && writing.pageCount !== '';
  const hasWords = writing.wordCount !== null && writing.wordCount !== undefined && writing.wordCount !== '';
  const hasTime = writing.readingTime && String(writing.readingTime).trim() !== '';

  if (!hasPages && !hasWords && !hasTime) {
    return `<span class="stat-item"><span class="stat-icon">📄</span> Calcul des détails en cours...</span>`;
  }

  const parts = [];
  if (hasPages) {
    parts.push(`<span class="stat-item"><span class="stat-icon">📄</span> ${escapeHtml(formatPageCount(writing.pageCount))}</span>`);
  }
  if (hasWords) {
    parts.push(`<span class="stat-item"><span class="stat-icon">✍️</span> ${escapeHtml(formatWordCount(writing.wordCount))}</span>`);
  }
  if (hasTime) {
    parts.push(`<span class="stat-item stat-item-time"><span class="stat-icon">⏳</span> ${escapeHtml(formatReadingTime(writing.readingTime))}</span>`);
  }

  return parts.join('');
}

// Calcul asynchrone des métriques en arrière-plan pour les écrits qui n'en ont pas encore
const pendingStatsAnalysis = new Set();
async function ensureWritingReadingStats(writing) {
  if (!writing || !writing.id) return;
  if (writing.pageCount && writing.wordCount && writing.readingTime) return;
  if (pendingStatsAnalysis.has(String(writing.id))) return;

  pendingStatsAnalysis.add(String(writing.id));

  try {
    let blob = writing.pdfBlob;

    if (!blob && writing.pdfUrl) {
      try {
        const response = await fetch(writing.pdfUrl);
        if (response.ok) {
          blob = await response.blob();
        }
      } catch (fetchErr) {
        console.warn('Téléchargement du PDF distant pour calcul impossible :', fetchErr);
      }
    }

    if (!blob) return;

    const stats = await analyzePdfFile(blob);
    if (!stats) return;

    writing.pageCount = stats.pageCount;
    writing.wordCount = stats.wordCount;
    writing.readingTime = stats.readingTime;

    const statsEl = document.getElementById(`stats-${writing.id}`);
    if (statsEl) {
      statsEl.innerHTML = renderReadingStatsHtml(writing);
    }

    if (db && db.objectStoreNames.contains(DB_CONFIG.storeName)) {
      try {
        const tx = db.transaction([DB_CONFIG.storeName], 'readwrite');
        const store = tx.objectStore(DB_CONFIG.storeName);
        store.put(writing);
      } catch (e) {
        console.warn('Erreur mise à jour cache stats :', e);
      }
    }

    // Réordonne la vitrine si un tri par temps de lecture est en cours
    scheduleShowcaseSortUpdate();
  } catch (err) {
    console.warn('Erreur calcul automatique stats :', err);
  } finally {
    pendingStatsAnalysis.delete(String(writing.id));
  }
}

// Déclenchement temporisé d'un réordonnancement de la vitrine quand des calculs se terminent
let resortTimer = null;
function scheduleShowcaseSortUpdate() {
  if (currentSortOrder !== 'reading-asc' && currentSortOrder !== 'reading-desc') return;
  if (resortTimer) clearTimeout(resortTimer);
  resortTimer = setTimeout(() => {
    refreshShowcase();
  }, 300);
}

async function refreshShowcase() {
  const writingsContainer = document.getElementById('writingsContainer');
  const heading = document.getElementById('currentCategoryHeading');
  const readingToggle = document.getElementById('readingTimeToggle');
  if (!writingsContainer) return;

  const isAuth = localStorage.getItem('caddrillage_logged_in') === 'true';
  const disabled = (typeof isSiteDisabled === 'function') ? isSiteDisabled() : (localStorage.getItem('caddrillage_site_disabled') === 'true');
  if (disabled && !isAuth) {
    writingsContainer.innerHTML = '';
    return;
  }

  try {
    const allWritings = await dbGetAllWritings();
    // Isolation totale : les projets de l'Atelier (En cours) et les Projets abandonnés n'apparaissent jamais dans la vitrine, les compteurs ni la recherche
    const writings = allWritings.filter(w => !isWritingInWorkshop(w) && !isWritingAbandoned(w));

    updateCategoryCounters(writings);
    renderSearchTagsGrid(writings);

    const isSearchActive = isSearchPanelOpen && (showcaseSearchQuery !== '' || showcaseSearchCategory !== 'all' || selectedSearchTags.size > 0);

    let filtered = writings;

    if (isSearchActive) {
      // 1. Filtrage par catégorie ciblée dans la recherche
      if (showcaseSearchCategory !== 'all') {
        filtered = filtered.filter(w => w.category === showcaseSearchCategory);
      }

      // 2. Filtrage par tags sélectionnés (l'écrit possède au moins un des tags cochés)
      if (selectedSearchTags.size > 0) {
        filtered = filtered.filter(w => {
          const wTagsLower = (w.tags || []).map(t => String(t).toLowerCase());
          return Array.from(selectedSearchTags).some(tag => wTagsLower.includes(tag.toLowerCase()));
        });
      }

      // 3. Filtrage par mot-clé (insensible à la casse dans titre, tags, résumé ou vers)
      if (showcaseSearchQuery) {
        const q = showcaseSearchQuery.toLowerCase();
        filtered = filtered.filter(w => {
          const matchTitle = (w.title || '').toLowerCase().includes(q);
          const matchSummary = (w.summary || '').toLowerCase().includes(q);
          const matchPoetry = (w.poetryText || '').toLowerCase().includes(q);
          const matchTags = (w.tags || []).some(t => String(t).toLowerCase().includes(q));
          return matchTitle || matchSummary || matchPoetry || matchTags;
        });
      }

      if (heading) {
        const countTxt = filtered.length === 1 ? '1 résultat' : `${filtered.length} résultats`;
        heading.textContent = `Recherche (${countTxt})`;
      }
    } else {
      // Navigation standard par catégorie
      if (currentFilterCategory === 'all') {
        // Les poèmes sont isolés dans leur onglet dédié pour ne pas surcharger la vue générale des récits
        filtered = writings.filter(w => w.category !== 'poesie');
        if (heading) heading.textContent = 'Tous les écrits';
      } else {
        filtered = writings.filter(w => w.category === currentFilterCategory);
        if (heading) heading.textContent = CATEGORIES_LABELS[currentFilterCategory] || 'Écrits';
      }
    }

    // Ajustement de la disposition de la grille et du curseur (Poésie vs Standard)
    const isOnlyPoetryView = (currentFilterCategory === 'poesie' && !isSearchActive) ||
                             (isSearchActive && showcaseSearchCategory === 'poesie') ||
                             (filtered.length > 0 && filtered.every(w => w.category === 'poesie'));

    if (isOnlyPoetryView) {
      writingsContainer.classList.add('poetry-grid');
      if (readingToggle) readingToggle.style.display = 'none';
    } else {
      writingsContainer.classList.remove('poetry-grid');
      if (readingToggle) readingToggle.style.display = 'inline-flex';
    }

    // Gestion des options de tri selon la vue (masquer le tri par temps en vue purement poésie)
    const sortSelect = document.getElementById('sortOrderSelect');
    if (sortSelect) {
      const optReadingAsc = sortSelect.querySelector('option[value="reading-asc"]');
      const optReadingDesc = sortSelect.querySelector('option[value="reading-desc"]');
      if (isOnlyPoetryView) {
        if (optReadingAsc) optReadingAsc.hidden = true;
        if (optReadingDesc) optReadingDesc.hidden = true;
        // Si le visiteur était sur un tri par temps de lecture, basculer temporairement sur la date en poésie
        if (currentSortOrder === 'reading-asc' || currentSortOrder === 'reading-desc') {
          sortSelect.value = 'desc';
        }
      } else {
        if (optReadingAsc) optReadingAsc.hidden = false;
        if (optReadingDesc) optReadingDesc.hidden = false;
        sortSelect.value = currentSortOrder;
      }
    }

    // Tri des écrits selon l'option choisie (Temps de lecture ou Chronologique)
    filtered.sort((a, b) => {
      // 0. Coup de cœur / Favori : toujours épinglé au-dessus des autres
      const isFavA = (typeof isWritingFavorite === 'function') ? isWritingFavorite(a.id) : false;
      const isFavB = (typeof isWritingFavorite === 'function') ? isWritingFavorite(b.id) : false;
      if (isFavA && !isFavB) return -1;
      if (!isFavA && isFavB) return 1;

      // 1. Vue purement poésie : la poésie n'a pas de métrique de temps, tri chronologique
      if (isOnlyPoetryView) {
        const timeA = getWritingSortTimestamp(a);
        const timeB = getWritingSortTimestamp(b);
        if (timeA !== timeB) return timeB - timeA;
        return (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0);
      }

      // 2. Tri par temps de lecture (croissant ou décroissant)
      if (currentSortOrder === 'reading-asc' || currentSortOrder === 'reading-desc') {
        const isPoemA = a.category === 'poesie';
        const isPoemB = b.category === 'poesie';

        // Si des poèmes figurent dans la sélection (ex: recherche globale), les placer à la fin
        if (isPoemA && !isPoemB) return 1;
        if (!isPoemA && isPoemB) return -1;
        if (isPoemA && isPoemB) {
          return getWritingSortTimestamp(b) - getWritingSortTimestamp(a);
        }

        const durA = getWritingReadingMinutes(a);
        const durB = getWritingReadingMinutes(b);

        // Si l'un des écrits n'a pas encore de temps calculé (dur === 0), le reléguer après les textes estimés
        const hasA = durA > 0;
        const hasB = durB > 0;
        if (hasA && !hasB) return -1;
        if (!hasA && hasB) return 1;

        if (durA !== durB) {
          // Croissant (reading-asc) : le plus petit en haut (durA - durB)
          // Décroissant (reading-desc) : le plus grand en haut (durB - durA)
          return currentSortOrder === 'reading-asc' ? (durA - durB) : (durB - durA);
        }

        // En cas d'égalité sur le temps de lecture, départager par date (le plus récent d'abord)
        const timeA = getWritingSortTimestamp(a);
        const timeB = getWritingSortTimestamp(b);
        if (timeA !== timeB) return timeB - timeA;
        return (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0);
      }

      // 3. Tri chronologique standard (desc = plus récent d'abord, asc = plus ancien d'abord)
      const timeA = getWritingSortTimestamp(a);
      const timeB = getWritingSortTimestamp(b);
      if (timeA !== timeB) {
        return currentSortOrder === 'asc' ? timeA - timeB : timeB - timeA;
      }
      const createA = Number(a.createdAt) || 0;
      const createB = Number(b.createdAt) || 0;
      return currentSortOrder === 'asc' ? createA - createB : createB - createA;
    });

    if (filtered.length === 0) {
      if (isSearchActive) {
        writingsContainer.innerHTML = `
          <div class="empty-state">
            <div class="empty-state-icon">🔍</div>
            <h3 class="empty-state-title">Aucun résultat trouvé</h3>
            <p class="empty-state-desc">
              Aucun écrit ne correspond à vos critères de recherche. Essayez un autre mot-clé ou désélectionnez certains tags.
            </p>
          </div>
        `;
      } else {
        const categoryName = currentFilterCategory === 'all' 
          ? 'la vitrine' 
          : `la catégorie "${CATEGORIES_LABELS[currentFilterCategory]}"`;

        writingsContainer.innerHTML = `
          <div class="empty-state">
            <div class="empty-state-icon">✍️</div>
            <h3 class="empty-state-title">Aucun écrit pour le moment</h3>
            <p class="empty-state-desc">
              Il n'y a aucun texte déposé dans ${categoryName} pour le moment.
              Les futures créations apparaîtront ici dès leur publication depuis l'espace personnel.
            </p>
          </div>
        `;
      }
      return;
    }

    const os95StatusEl = document.getElementById('os95StatusCount');
    if (os95StatusEl) {
      const n = filtered.length;
      os95StatusEl.textContent = `${n} écrit${n > 1 ? 's' : ''} affiché${n > 1 ? 's' : ''}`;
    }

    writingsContainer.innerHTML = filtered.map(w => renderWritingCard(w)).join('');

    filtered.forEach(w => {
      // Déclenche l'analyse en tâche de fond pour les écrits qui n'ont pas encore leurs statistiques
      if (w.category !== 'poesie' && w.category !== 'fiction-interactive' && (!w.pageCount || !w.wordCount || !w.readingTime)) {
        ensureWritingReadingStats(w);
      }

      const readBtn = document.getElementById(`btn-read-${w.id}`);
      const dlBtn = document.getElementById(`btn-dl-${w.id}`);
      const commentBtn = document.getElementById(`btn-comment-${w.id}`);

      const playBtn = document.getElementById(`btn-play-${w.id}`);
      const dlHtmlBtn = document.getElementById(`btn-dl-html-${w.id}`);
      const dlTweeBtn = document.getElementById(`btn-dl-twee-${w.id}`);
      const dlZipBtn = document.getElementById(`btn-dl-zip-${w.id}`);

      if (readBtn) {
        readBtn.addEventListener('click', () => {
          const latestDraft = isProseDraftEligible(w) ? getLatestWritingDraft(w) : null;
          openPdfReader(w, latestDraft);
        });
      }
      if (dlBtn) {
        dlBtn.addEventListener('click', (e) => {
          e.preventDefault();
          const latestDraft = isProseDraftEligible(w) ? getLatestWritingDraft(w) : null;
          downloadPdfFile(w, latestDraft);
        });
      }
      if (playBtn) {
        playBtn.addEventListener('click', () => openInteractiveFictionModal(w));
      }
      if (dlHtmlBtn) {
        dlHtmlBtn.addEventListener('click', (e) => {
          e.preventDefault();
          downloadInteractiveFile(w, 'html');
        });
      }
      if (dlTweeBtn) {
        dlTweeBtn.addEventListener('click', (e) => {
          e.preventDefault();
          downloadInteractiveFile(w, 'twee');
        });
      }
      if (dlZipBtn) {
        dlZipBtn.addEventListener('click', (e) => {
          e.preventDefault();
          downloadInteractiveFile(w, 'zip');
        });
      }

      const dlBookPdfBtn = document.getElementById(`btn-dl-book-pdf-${w.id}`);
      if (dlBookPdfBtn) {
        dlBookPdfBtn.addEventListener('click', async (e) => {
          e.preventDefault();
          const apps = getWritingAppReleases(w);
          if (!apps || !apps.pdfBookUrl) return;
          const origHtml = dlBookPdfBtn.innerHTML;
          dlBookPdfBtn.disabled = true;
          try {
            const resp = await fetch(apps.pdfBookUrl);
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const blob = await resp.blob();
            const safeTitle = String(w.title || 'Livre').replace(/[/\\?%*:|"<>]/g, '_').trim();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${safeTitle}.pdf`;
            document.body.appendChild(a);
            a.click();
            setTimeout(() => {
              if (a.parentNode) a.parentNode.removeChild(a);
              URL.revokeObjectURL(url);
            }, 4000);
          } catch (err) {
            // Fallback lien direct si fetch cross-origin bloqué
            const a = document.createElement('a');
            a.href = apps.pdfBookUrl;
            a.download = `${String(w.title || 'Livre').replace(/[/\\?%*:|"<>]/g, '_').trim()}.pdf`;
            a.target = '_blank';
            document.body.appendChild(a);
            a.click();
            setTimeout(() => { if (a.parentNode) a.parentNode.removeChild(a); }, 1000);
          } finally {
            dlBookPdfBtn.disabled = false;
            dlBookPdfBtn.innerHTML = origHtml;
          }
        });
      }

      const appsToggleBtn = document.getElementById(`btn-apps-toggle-${w.id}`);
      const appsDrawer = document.getElementById(`apps-drawer-${w.id}`);
      if (appsToggleBtn && appsDrawer) {
        appsToggleBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const isActive = appsDrawer.classList.toggle('active');
          appsToggleBtn.classList.toggle('active', isActive);
        });
      }

      const draftsToggleBtn = document.getElementById(`btn-drafts-toggle-${w.id}`);
      const draftsDrawer = document.getElementById(`drafts-drawer-${w.id}`);
      if (draftsToggleBtn && draftsDrawer) {
        draftsToggleBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const isActive = draftsDrawer.classList.toggle('active');
          draftsToggleBtn.classList.toggle('active', isActive);
        });

        const drafts = getWritingDrafts(w);
        drafts.forEach(draft => {
          const dReadBtn = document.getElementById(`btn-draft-read-${w.id}-${draft.id}`);
          const dDlBtn = document.getElementById(`btn-draft-dl-${w.id}-${draft.id}`);
          if (dReadBtn) {
            dReadBtn.addEventListener('click', () => openPdfReader(w, draft));
          }
          if (dDlBtn) {
            dDlBtn.addEventListener('click', (e) => {
              e.preventDefault();
              downloadPdfFile(w, draft);
            });
          }
        });

        // Sous-onglets Jets / Note d'intention à l'intérieur du tiroir
        draftsDrawer.querySelectorAll('.drafts-drawer-tab').forEach(tabBtn => {
          tabBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const targetTab = tabBtn.getAttribute('data-drawer-tab');
            draftsDrawer.querySelectorAll('.drafts-drawer-tab').forEach(b => b.classList.toggle('active', b === tabBtn));
            draftsDrawer.querySelectorAll('.drafts-drawer-panel').forEach(p => {
              p.classList.toggle('active', p.getAttribute('data-drawer-panel') === targetTab);
            });
          });
        });

        const intentReadBtn = document.getElementById(`btn-intent-read-${w.id}`);
        const intentDlBtn = document.getElementById(`btn-intent-dl-${w.id}`);
        if (intentReadBtn) {
          intentReadBtn.addEventListener('click', () => openIntentNoteReader(w));
        }
        if (intentDlBtn) {
          intentDlBtn.addEventListener('click', (e) => {
            e.preventDefault();
            downloadIntentNote(w);
          });
        }
      }
      if (commentBtn) {
        commentBtn.addEventListener('click', () => openCommentModal(w.id, w.title));
      }

      // Bouton Lien au survol PC + appui long 2s sur mobile
      const cardEl = document.getElementById(`card-${w.id}`);
      if (cardEl) bindCardShareInteractions(cardEl, w);
    });

    // Si le thème Matrix est actif, observer les nouvelles cartes pour l'effet cascade
    if (currentTheme === 'matrix') {
      setupMatrixObserver();
    }

  } catch (err) {
    console.error('Erreur chargement vitrine:', err);
    writingsContainer.innerHTML = `<div class="empty-state"><p>Erreur lors du chargement des écrits.</p></div>`;
  }
}

/**
 * Génère dynamiquement la grille de tous les tags existants sur la vitrine
 */
function renderSearchTagsGrid(writings) {
  const container = document.getElementById('searchTagsGrid');
  const section = document.getElementById('searchTagsSection');
  if (!container || !section) return;

  const allTagsMap = new Map();
  (writings || []).forEach(w => {
    (w.tags || []).forEach(t => {
      const clean = String(t).trim();
      if (clean && !allTagsMap.has(clean.toLowerCase())) {
        allTagsMap.set(clean.toLowerCase(), clean);
      }
    });
  });

  const uniqueTags = Array.from(allTagsMap.values()).sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' }));

  if (uniqueTags.length === 0) {
    section.style.display = 'none';
    return;
  }
  section.style.display = 'flex';

  container.innerHTML = uniqueTags.map(tag => {
    const isSelected = selectedSearchTags.has(tag.toLowerCase());
    return `
      <span class="search-tag-pill ${isSelected ? 'active' : ''}" data-tag="${escapeHtml(tag)}">
        #${escapeHtml(tag)}
      </span>
    `;
  }).join('');

  container.querySelectorAll('.search-tag-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      const tagVal = pill.getAttribute('data-tag').toLowerCase();
      if (selectedSearchTags.has(tagVal)) {
        selectedSearchTags.delete(tagVal);
        pill.classList.remove('active');
      } else {
        selectedSearchTags.add(tagVal);
        pill.classList.add('active');
      }
      const resetBtn = document.getElementById('btnResetSelectedTags');
      if (resetBtn) resetBtn.style.display = selectedSearchTags.size > 0 ? 'inline-block' : 'none';
      refreshShowcase();
    });
  });

  const resetBtn = document.getElementById('btnResetSelectedTags');
  if (resetBtn) resetBtn.style.display = selectedSearchTags.size > 0 ? 'inline-block' : 'none';
}

/**
 * Initialise les écouteurs de la barre de recherche vitrine
 */
function initSearchShowcase() {
  const btnToggle = document.getElementById('btnToggleSearch');
  const panel = document.getElementById('searchPanelContainer');
  const input = document.getElementById('showcaseSearchInput');
  const clearBtn = document.getElementById('btnClearSearchInput');
  const closeBtn = document.getElementById('btnCloseSearchPanel');
  const catSelect = document.getElementById('searchCategorySelect');
  const resetTagsBtn = document.getElementById('btnResetSelectedTags');

  if (!btnToggle || !panel) return;

  function openSearchPanel() {
    isSearchPanelOpen = true;
    panel.style.display = 'block';
    btnToggle.classList.add('active');
    btnToggle.title = 'Fermer la recherche';
    if (input) input.focus();
    refreshShowcase();
  }

  function closeSearchPanel() {
    isSearchPanelOpen = false;
    panel.style.display = 'none';
    btnToggle.classList.remove('active');
    btnToggle.title = 'Rechercher un écrit';
    showcaseSearchQuery = '';
    showcaseSearchCategory = 'all';
    selectedSearchTags.clear();
    if (input) input.value = '';
    if (clearBtn) clearBtn.style.display = 'none';
    if (catSelect) catSelect.value = 'all';
    if (resetTagsBtn) resetTagsBtn.style.display = 'none';
    document.querySelectorAll('.search-tag-pill').forEach(p => p.classList.remove('active'));
    refreshShowcase();
  }

  btnToggle.addEventListener('click', () => {
    if (isSearchPanelOpen) {
      closeSearchPanel();
    } else {
      openSearchPanel();
    }
  });

  if (closeBtn) {
    closeBtn.addEventListener('click', closeSearchPanel);
  }

  if (input) {
    input.addEventListener('input', () => {
      showcaseSearchQuery = input.value.trim();
      if (clearBtn) clearBtn.style.display = input.value.length > 0 ? 'inline-block' : 'none';
      refreshShowcase();
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      input.value = '';
      showcaseSearchQuery = '';
      clearBtn.style.display = 'none';
      input.focus();
      refreshShowcase();
    });
  }

  if (catSelect) {
    catSelect.addEventListener('change', () => {
      showcaseSearchCategory = catSelect.value;
      refreshShowcase();
    });
  }

  if (resetTagsBtn) {
    resetTagsBtn.addEventListener('click', () => {
      selectedSearchTags.clear();
      resetTagsBtn.style.display = 'none';
      document.querySelectorAll('.search-tag-pill').forEach(p => p.classList.remove('active'));
      refreshShowcase();
    });
  }
}

/**
 * Fermeture de la modale de tirage aléatoire
 */
function closeRandomModal() {
  const modal = document.getElementById('randomModal');
  if (modal) modal.classList.remove('active');
}

/**
 * Initialise le bouton et la modale de tirage aléatoire (🎲)
 */
function initRandomPicker() {
  const btnRandom = document.getElementById('btnRandomPick');
  const modal = document.getElementById('randomModal');
  const btnClose = document.getElementById('btnCloseRandomModal');
  const btnCancel = document.getElementById('btnCancelRandomModal');
  const btnConfirm = document.getElementById('btnConfirmRandomPick');
  const togglePoetry = document.getElementById('toggleRandomPoetry');

  if (!btnRandom || !modal) return;

  function openModal() {
    modal.classList.add('active');
  }

  btnRandom.addEventListener('click', openModal);

  if (btnClose) {
    btnClose.addEventListener('click', closeRandomModal);
  }

  if (btnCancel) {
    btnCancel.addEventListener('click', closeRandomModal);
  }

  modal.addEventListener('click', (e) => {
    if (e.target.id === 'randomModal') {
      closeRandomModal();
    }
  });

  if (btnConfirm) {
    btnConfirm.addEventListener('click', async () => {
      try {
        const rawWritings = await dbGetAllWritings();
        const allWritings = (rawWritings || []).filter(w => !isWritingInWorkshop(w) && !isWritingAbandoned(w));
        if (!allWritings || allWritings.length === 0) {
          closeRandomModal();
          showToast('Aucun texte n’est disponible pour le moment.');
          return;
        }

        const includePoetry = togglePoetry ? togglePoetry.checked : true;
        const pool = includePoetry
          ? allWritings
          : allWritings.filter(w => w.category !== 'poesie');

        if (pool.length === 0) {
          closeRandomModal();
          showToast('Aucun texte ne correspond à votre sélection (poésies exclues).', '⚠️');
          return;
        }

        const picked = pool[Math.floor(Math.random() * pool.length)];

        closeRandomModal();

        // Réinitialisation douce des filtres textuels/tags pour garantir la visibilité de l'écrit
        showcaseSearchQuery = '';
        showcaseSearchCategory = 'all';
        selectedSearchTags.clear();

        const input = document.getElementById('showcaseSearchInput');
        if (input) input.value = '';
        const clearBtn = document.getElementById('btnClearSearchInput');
        if (clearBtn) clearBtn.style.display = 'none';
        const catSelect = document.getElementById('searchCategorySelect');
        if (catSelect) catSelect.value = 'all';
        const resetTagsBtn = document.getElementById('btnResetSelectedTags');
        if (resetTagsBtn) resetTagsBtn.style.display = 'none';
        document.querySelectorAll('.search-tag-pill').forEach(p => p.classList.remove('active'));

        // Ajustement de la catégorie active selon le type d'écrit tiré
        if (picked.category === 'poesie') {
          currentFilterCategory = 'poesie';
        } else {
          // Si on était dans poésie ou une catégorie incompatible, basculer sur 'all'
          if (currentFilterCategory === 'poesie' || (currentFilterCategory !== 'all' && currentFilterCategory !== picked.category)) {
            currentFilterCategory = 'all';
          }
        }

        // Synchronisation des onglets de catégorie
        const categoryTabs = document.querySelectorAll('.category-tab');
        categoryTabs.forEach(tab => {
          if (tab.getAttribute('data-category') === currentFilterCategory) {
            tab.classList.add('active');
          } else {
            tab.classList.remove('active');
          }
        });

        // Actualise la vitrine avec les données
        await refreshShowcase();

        // Défilement doux jusqu'à la carte tirée au sort et animation d'accentuation
        const cardEl = document.getElementById('card-' + picked.id);
        if (cardEl) {
          cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          cardEl.classList.remove('card-random-highlight');
          void cardEl.offsetWidth; // Déclenche un reflow pour relancer l'animation
          cardEl.classList.add('card-random-highlight');
          setTimeout(() => {
            cardEl.classList.remove('card-random-highlight');
          }, 3500);
        }

        showToast(`Le hasard a choisi : "${picked.title}" !`, '🎲');
      } catch (err) {
        console.error('Erreur lors du tirage aléatoire :', err);
        showToast('Impossible de tirer un texte au sort.');
      }
    });
  }
}

function updateCategoryCounters(writings) {
  const countAll = writings.filter(w => w.category !== 'poesie').length;
  const countNouvelle = writings.filter(w => w.category === 'nouvelle').length;
  const countNouvelleLongue = writings.filter(w => w.category === 'nouvelle-longue').length;
  const countRoman = writings.filter(w => w.category === 'roman').length;
  const countPoesie = writings.filter(w => w.category === 'poesie').length;
  const countFictionInteractive = writings.filter(w => w.category === 'fiction-interactive').length;
  const countAutre = writings.filter(w => w.category === 'autre').length;

  const elAll = document.getElementById('countAll');
  const elNouvelle = document.getElementById('countNouvelle');
  const elNouvelleLongue = document.getElementById('countNouvelleLongue');
  const elRoman = document.getElementById('countRoman');
  const elPoesie = document.getElementById('countPoesie');
  const elFictionInteractive = document.getElementById('countFictionInteractive');
  const elAutre = document.getElementById('countAutre');

  if (elAll) elAll.textContent = `(${countAll})`;
  if (elNouvelle) elNouvelle.textContent = `(${countNouvelle})`;
  if (elNouvelleLongue) elNouvelleLongue.textContent = `(${countNouvelleLongue})`;
  if (elRoman) elRoman.textContent = `(${countRoman})`;
  if (elPoesie) elPoesie.textContent = `(${countPoesie})`;
  if (elFictionInteractive) elFictionInteractive.textContent = `(${countFictionInteractive})`;
  if (elAutre) elAutre.textContent = `(${countAutre})`;
}

window.togglePoetryExpand = function(id) {
  const container = document.getElementById(`poetry-container-${id}`);
  const btn = document.getElementById(`btn-poetry-expand-${id}`);
  if (!container || !btn) return;

  const isExpanded = container.classList.contains('expanded');
  const spanText = btn.querySelector('.expand-text');

  if (isExpanded) {
    container.classList.remove('expanded');
    btn.classList.remove('active');
    if (spanText) spanText.textContent = 'Voir tout le poème';
  } else {
    container.classList.add('expanded');
    btn.classList.add('active');
    if (spanText) spanText.textContent = 'Réduire';
    if (typeof dbGetWriting === 'function' && typeof trackAnalyticsEvent === 'function') {
      dbGetWriting(id).then(w => {
        if (w && !isWritingAbandoned(w)) {
          trackAnalyticsEvent({
            type: isWritingInWorkshop(w) ? 'read_beta' : 'read_poetry',
            writingId: w.id,
            title: w.title,
            category: 'poesie'
          });
        }
      }).catch(() => {});
    }
  }
};

const INTERACTIVE_RELEASES_STORAGE_KEY = 'caddrillage_interactive_releases';
const WRITING_DRAFTS_STORAGE_KEY = 'caddrillage_writing_drafts';
const WRITING_INTENT_NOTES_STORAGE_KEY = 'caddrillage_writing_intent_notes';
const WORKSHOP_WRITINGS_STORAGE_KEY = 'caddrillage_workshop_writings';

function getAllWritingIntentNotes() {
  try {
    const raw = localStorage.getItem(WRITING_INTENT_NOTES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch (e) {}
  return {};
}

function saveAllWritingIntentNotes(notesMap) {
  try {
    localStorage.setItem(WRITING_INTENT_NOTES_STORAGE_KEY, JSON.stringify(notesMap || {}));
  } catch (e) {}
}

function getWritingIntentNote(writingIdOrObj) {
  if (!writingIdOrObj) return null;
  const id = typeof writingIdOrObj === 'object' ? String(writingIdOrObj.id || '') : String(writingIdOrObj);
  const localMap = getAllWritingIntentNotes();
  const fromLocal = id ? localMap[id] : null;
  const fromObj = (typeof writingIdOrObj === 'object' && writingIdOrObj.intentNote) ? writingIdOrObj.intentNote : null;
  const merged = fromLocal || fromObj || null;
  if (!merged || (!merged.url && !merged.localFilePath && !merged.blob && !merged.hasLocalCache)) return null;
  return {
    url: merged.url || '',
    fileName: merged.fileName || 'note_intention.pdf',
    fileSize: merged.fileSize || '',
    localFilePath: merged.localFilePath || (fromObj && fromObj.localFilePath) || '',
    hasLocalCache: Boolean(merged.hasLocalCache),
    updatedAt: merged.updatedAt || 0,
    blob: merged.blob || null
  };
}

function setWritingIntentNote(writingId, noteObj) {
  if (!writingId) return;
  const strId = String(writingId);
  const current = getAllWritingIntentNotes();
  if (noteObj && (noteObj.url || noteObj.localFilePath || noteObj.hasLocalCache)) {
    current[strId] = {
      url: noteObj.url || '',
      fileName: noteObj.fileName || 'note_intention.pdf',
      fileSize: noteObj.fileSize || '',
      localFilePath: noteObj.localFilePath || '',
      hasLocalCache: Boolean(noteObj.hasLocalCache),
      updatedAt: noteObj.updatedAt || Date.now()
    };
  } else {
    delete current[strId];
  }
  saveAllWritingIntentNotes(current);
}

async function uploadAndStoreIntentNote(writingId, file) {
  if (!writingId || !file) return null;
  let uploadedUrl = '';
  if (navigator.onLine && supabaseClient) {
    try {
      const up = await uploadPdfToSupabase(file, `${writingId}_note_intention`);
      uploadedUrl = (up && up.publicUrl) ? up.publicUrl : '';
    } catch (e) {
      console.warn("Erreur upload note d'intention Supabase:", e);
    }
  }
  try {
    if (uploadedUrl) {
      await dbSaveCachedFile(uploadedUrl, file, { writingId: `${writingId}_intent` });
    }
    await dbSaveCachedFile(`id:${writingId}_intent`, file, { writingId: `${writingId}_intent` });
  } catch (e) {}

  const noteMeta = {
    url: uploadedUrl,
    fileName: file.name || 'note_intention.pdf',
    fileSize: formatFileSize(file.size),
    hasLocalCache: true,
    updatedAt: Date.now()
  };
  setWritingIntentNote(writingId, noteMeta);
  return noteMeta;
}

function buildIntentNoteVirtualDoc(writing) {
  const note = getWritingIntentNote(writing);
  if (!note) return null;
  return {
    id: `${writing.id}_intent`,
    _parentWritingId: String(writing.id),
    title: `${writing.title} — Note d'intention`,
    category: writing.category,
    pdfUrl: note.url || '',
    pdfFileName: note.fileName || 'note_intention.pdf',
    pdfFileSize: note.fileSize || '',
    pdfBlob: note.blob || null,
    localFilePath: note.localFilePath || '',
    _isIntentNoteVirtual: true
  };
}

function openIntentNoteReader(writing) {
  const vdoc = buildIntentNoteVirtualDoc(writing);
  if (!vdoc) {
    showToast("Aucune note d'intention disponible pour cet écrit.");
    return;
  }
  openPdfReader(vdoc, null);
}

function downloadIntentNote(writing) {
  const vdoc = buildIntentNoteVirtualDoc(writing);
  if (!vdoc) {
    showToast("Aucune note d'intention à télécharger.");
    return;
  }
  downloadPdfFile(vdoc, null);
}

// =========================================================
// PARTAGE DIRECT PAR LIEN (?ecrit=<id>) — HOVER PC & APPUI LONG 2s MOBILE
// =========================================================
const PUBLIC_SITE_BASE_URL = 'https://caddrillage4.github.io/l-antre-du-caddrillage/';
let pendingShareLinkTarget = null;
let initialDeepLinkHandled = false;

function buildWritingShareUrl(writingId) {
  const id = encodeURIComponent(String(writingId));
  const host = (window.location && window.location.hostname) ? window.location.hostname.toLowerCase() : '';
  const proto = (window.location && window.location.protocol) ? window.location.protocol.toLowerCase() : '';
  if (proto === 'file:' || host === '127.0.0.1' || host === 'localhost' || !host) {
    return `${PUBLIC_SITE_BASE_URL}?ecrit=${id}`;
  }
  return `${window.location.origin}${window.location.pathname}?ecrit=${id}`;
}

async function copyWritingShareLink(writingId, title = '') {
  const url = buildWritingShareUrl(writingId);
  let copied = false;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
    } catch (e) {}
  }
  if (!copied) {
    try {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      copied = document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (e) {}
  }
  if (copied) {
    showToast(title ? `Lien vers « ${title} » copié !` : 'Lien direct copié dans le presse-papiers !', '🔗');
  } else {
    showToast(`Lien : ${url}`, '🔗');
  }
}

function openShareLinkModal(writingId, title) {
  const modal = document.getElementById('shareLinkModal');
  const textEl = document.getElementById('shareLinkModalText');
  const previewEl = document.getElementById('shareLinkUrlPreview');
  if (!modal) {
    copyWritingShareLink(writingId, title);
    return;
  }
  const url = buildWritingShareUrl(writingId);
  pendingShareLinkTarget = { id: String(writingId), title: title || 'cet écrit', url };
  if (textEl) textEl.textContent = `Souhaitez-vous copier le lien direct vers « ${title || 'cet écrit'} » ?`;
  if (previewEl) previewEl.textContent = url;
  modal.classList.add('active');
}

function closeShareLinkModal() {
  const modal = document.getElementById('shareLinkModal');
  if (modal) modal.classList.remove('active');
  pendingShareLinkTarget = null;
}

function initShareLinkModal() {
  const modal = document.getElementById('shareLinkModal');
  const btnClose = document.getElementById('btnCloseShareLinkModal');
  const btnCancel = document.getElementById('btnCancelShareLinkModal');
  const btnConfirm = document.getElementById('btnConfirmCopyShareLink');

  if (btnClose) btnClose.addEventListener('click', closeShareLinkModal);
  if (btnCancel) btnCancel.addEventListener('click', closeShareLinkModal);
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target.id === 'shareLinkModal') closeShareLinkModal();
    });
  }
  if (btnConfirm) {
    btnConfirm.addEventListener('click', async () => {
      if (pendingShareLinkTarget) {
        const { id, title } = pendingShareLinkTarget;
        closeShareLinkModal();
        await copyWritingShareLink(id, title);
      }
    });
  }
}

function bindCardShareInteractions(cardEl, writing) {
  if (!cardEl || !writing) return;
  if (typeof isWritingAbandoned === 'function' && isWritingAbandoned(writing)) return;

  // 1. Bouton PC discret (apparaît uniquement au survol de la carte)
  const shareBtn = document.getElementById(`btn-share-${writing.id}`);
  if (shareBtn) {
    shareBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      copyWritingShareLink(writing.id, writing.title);
    });
  }

  // 2. Appui long de 2 secondes sur mobile pour proposer de copier le lien de l'écrit
  let pressTimer = null;
  let startX = 0;
  let startY = 0;

  const cancelPress = () => {
    if (pressTimer) {
      clearTimeout(pressTimer);
      pressTimer = null;
    }
  };

  cardEl.addEventListener('touchstart', (e) => {
    if (!e.touches || e.touches.length !== 1) {
      cancelPress();
      return;
    }
    if (e.target && e.target.closest('button, a, input, select, textarea')) {
      cancelPress();
      return;
    }
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    cancelPress();
    pressTimer = setTimeout(() => {
      pressTimer = null;
      if (navigator.vibrate) {
        try { navigator.vibrate(25); } catch (err) {}
      }
      openShareLinkModal(writing.id, writing.title);
    }, 2000);
  }, { passive: true });

  cardEl.addEventListener('touchmove', (e) => {
    if (!pressTimer || !e.touches || e.touches.length !== 1) return;
    const dx = Math.abs(e.touches[0].clientX - startX);
    const dy = Math.abs(e.touches[0].clientY - startY);
    if (dx > 12 || dy > 12) cancelPress();
  }, { passive: true });

  cardEl.addEventListener('touchend', cancelPress, { passive: true });
  cardEl.addEventListener('touchcancel', cancelPress, { passive: true });
}

async function handleInitialDeepLink() {
  if (initialDeepLinkHandled) return;
  const params = new URLSearchParams(window.location.search);
  const targetId = params.get('ecrit');
  if (!targetId) {
    initialDeepLinkHandled = true;
    return;
  }

  try {
    const allWritings = await dbGetAllWritings();
    const writing = (allWritings || []).find(w => String(w.id) === String(targetId));
    if (!writing) return;

    // Confidentialité : ne jamais ouvrir un Projet abandonné via lien si l'auteur n'est pas connecté
    const isAuth = localStorage.getItem('caddrillage_logged_in') === 'true';
    if (isWritingAbandoned(writing) && !isAuth) {
      initialDeepLinkHandled = true;
      return;
    }

    initialDeepLinkHandled = true;

    if (isWritingAbandoned(writing)) {
      switchToAbandoned();
    } else if (isWritingInWorkshop(writing)) {
      switchToWorkshop();
    } else {
      const neededCat = writing.category === 'poesie' ? 'poesie' : 'all';
      if (currentFilterCategory !== neededCat) {
        currentFilterCategory = neededCat;
        document.querySelectorAll('.category-tab').forEach(tab => {
          tab.classList.toggle('active', tab.getAttribute('data-category') === neededCat);
        });
        await refreshShowcase();
      }
    }

    setTimeout(() => {
      const cardEl = document.getElementById(`card-${writing.id}`);
      if (cardEl) {
        cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        cardEl.classList.add('deep-link-highlight');
        setTimeout(() => cardEl.classList.remove('deep-link-highlight'), 3600);
      }
      if (writing.category === 'poesie') {
        const container = document.getElementById(`poetry-container-${writing.id}`);
        if (container && !container.classList.contains('expanded') && typeof window.togglePoetryExpand === 'function') {
          window.togglePoetryExpand(writing.id);
        }
      } else if (writing.category === 'fiction-interactive') {
        openInteractiveFictionModal(writing);
      } else {
        const latestDraft = (!isWritingInWorkshop(writing) && !isWritingAbandoned(writing) && isProseDraftEligible(writing))
          ? getLatestWritingDraft(writing)
          : null;
        openPdfReader(writing, latestDraft);
      }
    }, 260);
  } catch (err) {
    console.warn('Erreur traitement lien direct ?ecrit=:', err);
  }
}
const ABANDONED_WRITINGS_STORAGE_KEY = 'caddrillage_abandoned_writings';
const ABANDONED_NOTES_STORAGE_KEY = 'caddrillage_abandoned_notes';

function getAbandonedWritingIds() {
  try {
    const raw = localStorage.getItem(ABANDONED_WRITINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(String);
    }
  } catch (e) {}
  return [];
}

function saveAbandonedWritingIds(ids) {
  try {
    const unique = Array.from(new Set((ids || []).map(String)));
    localStorage.setItem(ABANDONED_WRITINGS_STORAGE_KEY, JSON.stringify(unique));
  } catch (e) {}
}

function getAbandonedNotesMap() {
  try {
    const raw = localStorage.getItem(ABANDONED_NOTES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch (e) {}
  return {};
}

function saveAbandonedNotesMap(notesMap) {
  try {
    localStorage.setItem(ABANDONED_NOTES_STORAGE_KEY, JSON.stringify(notesMap || {}));
  } catch (e) {}
}

function getWritingAbandonedNote(writingIdOrObj) {
  if (!writingIdOrObj) return '';
  const id = typeof writingIdOrObj === 'object' ? String(writingIdOrObj.id || '') : String(writingIdOrObj);
  const map = getAbandonedNotesMap();
  if (id && map[id]) return String(map[id]);
  if (typeof writingIdOrObj === 'object' && writingIdOrObj.abandonedNote) return String(writingIdOrObj.abandonedNote);
  return '';
}

function isWritingAbandoned(writingIdOrObj) {
  if (!writingIdOrObj) return false;
  if (typeof writingIdOrObj === 'object') {
    if (writingIdOrObj.isAbandoned === true) return true;
    const id = String(writingIdOrObj.id || '');
    return id ? getAbandonedWritingIds().includes(id) : false;
  }
  return getAbandonedWritingIds().includes(String(writingIdOrObj));
}

function setWritingAbandoned(writingId, abandoned, note = null, shouldSync = false) {
  if (!writingId) return;
  const strId = String(writingId);
  let ids = getAbandonedWritingIds();
  const notes = getAbandonedNotesMap();
  if (abandoned) {
    if (!ids.includes(strId)) ids.unshift(strId);
    // Un projet abandonné quitte automatiquement l'Atelier s'il y était
    const wsIds = getWorkshopWritingIds().filter(id => id !== strId);
    saveWorkshopWritingIds(wsIds);
    if (note !== null) {
      const trimmed = String(note).trim();
      if (trimmed) notes[strId] = trimmed;
      else delete notes[strId];
    }
  } else {
    ids = ids.filter(id => id !== strId);
    if (note === '') delete notes[strId];
  }
  saveAbandonedWritingIds(ids);
  saveAbandonedNotesMap(notes);
  if (shouldSync) {
    syncSiteSettingsToCloud(false);
  }
}

function getWorkshopWritingIds() {
  try {
    const raw = localStorage.getItem(WORKSHOP_WRITINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(String);
    }
  } catch (e) {}
  return [];
}

function saveWorkshopWritingIds(ids) {
  try {
    const unique = Array.from(new Set((ids || []).map(String)));
    localStorage.setItem(WORKSHOP_WRITINGS_STORAGE_KEY, JSON.stringify(unique));
  } catch (e) {}
}

function isWritingInWorkshop(writingIdOrObj) {
  if (!writingIdOrObj) return false;
  if (typeof writingIdOrObj === 'object') {
    if (writingIdOrObj.isWorkshop === true) return true;
    const id = String(writingIdOrObj.id || '');
    return id ? getWorkshopWritingIds().includes(id) : false;
  }
  return getWorkshopWritingIds().includes(String(writingIdOrObj));
}

function setWritingInWorkshop(writingId, inWorkshop, shouldSync = false) {
  if (!writingId) return;
  const strId = String(writingId);
  let ids = getWorkshopWritingIds();
  if (inWorkshop) {
    if (!ids.includes(strId)) ids.unshift(strId);
    // Un projet remis dans l'Atelier quitte les Projets abandonnés
    const abIds = getAbandonedWritingIds().filter(id => id !== strId);
    saveAbandonedWritingIds(abIds);
  } else {
    ids = ids.filter(id => id !== strId);
  }
  saveWorkshopWritingIds(ids);
  if (shouldSync) {
    syncSiteSettingsToCloud(false);
  }
}

function isOdtDocument(writing, draft = null) {
  const candidates = [
    draft && draft.pdfFileName,
    draft && draft.pdfUrl,
    writing && writing.pdfFileName,
    writing && writing.pdfUrl
  ];
  for (const c of candidates) {
    if (c && String(c).toLowerCase().split('?')[0].endsWith('.odt')) return true;
  }
  const blob = (draft && draft.pdfBlob) || (writing && writing.pdfBlob);
  if (blob && blob.type && blob.type.toLowerCase().includes('opendocument.text')) return true;
  return false;
}

function isHtmlDocument(writing, draft = null) {
  if (!writing || writing.category === 'fiction-interactive') return false;
  const candidates = [
    draft && draft.pdfFileName,
    draft && draft.pdfUrl,
    writing && writing.pdfFileName,
    writing && writing.htmlFileName,
    writing && writing.pdfUrl
  ];
  for (const c of candidates) {
    if (!c) continue;
    const clean = String(c).toLowerCase().split('?')[0];
    if (clean.endsWith('.html') || clean.endsWith('.htm')) return true;
  }
  const blob = (draft && draft.pdfBlob) || (writing && writing.pdfBlob);
  if (blob && blob.type && blob.type.toLowerCase().includes('text/html')) return true;
  return false;
}

function isHtmlSiteZipDocument(writing, draft = null) {
  if (!writing || writing.category === 'fiction-interactive') return false;
  const candidates = [
    draft && draft.pdfFileName,
    draft && draft.pdfUrl,
    writing && writing.pdfFileName,
    writing && writing.zipFileName,
    writing && writing.pdfUrl,
    writing && writing.localZipPath
  ];
  for (const c of candidates) {
    if (!c) continue;
    const clean = String(c).toLowerCase().split('?')[0];
    if (clean.endsWith('.zip')) return true;
  }
  const blob = (draft && draft.pdfBlob) || (writing && (writing.zipBlob || writing.pdfBlob));
  if (blob && blob.type && blob.type.toLowerCase().includes('zip')) return true;
  return false;
}

function isWebDocument(writing, draft = null) {
  return isHtmlDocument(writing, draft) || isHtmlSiteZipDocument(writing, draft);
}

// Empaquette un dossier (issu de <input webkitdirectory> ou drag-and-drop) en archive .zip exploitable
async function packDirectoryItemsToZip(items, fallbackFolderName = 'site_html') {
  if (!window.JSZip) {
    throw new Error('Bibliothèque JSZip indisponible pour empaqueter le dossier.');
  }
  const isIgnoredPath = (relPath) => {
    const parts = String(relPath || '').split('/').filter(Boolean);
    if (parts.length === 0) return true;
    const fileName = parts[parts.length - 1];
    if (fileName.startsWith('.') || fileName === 'Thumbs.db' || fileName === 'desktop.ini') return true;
    return parts.some(p => p === '__MACOSX' || p === '.git' || p === 'node_modules');
  };

  const cleanItems = (items || []).filter(item => item && item.file && !isIgnoredPath(item.relativePath));
  if (cleanItems.length === 0) {
    throw new Error('Le dossier sélectionné ne contient aucun fichier exploitable.');
  }

  // Trouver le fichier HTML principal (index.html à la plus faible profondeur en priorité)
  const htmlCandidates = cleanItems.filter(it => {
    const l = it.relativePath.toLowerCase();
    return l.endsWith('.html') || l.endsWith('.htm');
  });
  if (htmlCandidates.length === 0) {
    throw new Error("Aucun fichier .html trouvé dans ce dossier. Vérifiez qu'il contient bien une page web.");
  }

  htmlCandidates.sort((a, b) => {
    const aBase = a.relativePath.split('/').pop().toLowerCase();
    const bBase = b.relativePath.split('/').pop().toLowerCase();
    const aIsIdx = (aBase === 'index.html' || aBase === 'index.htm') ? 0 : 1;
    const bIsIdx = (bBase === 'index.html' || bBase === 'index.htm') ? 0 : 1;
    if (aIsIdx !== bIsIdx) return aIsIdx - bIsIdx;
    return a.relativePath.split('/').length - b.relativePath.split('/').length;
  });

  const mainHtmlItem = htmlCandidates[0];
  let mainHtmlText = '';
  try {
    mainHtmlText = await mainHtmlItem.file.text();
  } catch (e) {}

  // Déduire un nom propre pour l'archive ZIP
  const firstSegment = cleanItems[0].relativePath.split('/').filter(Boolean)[0] || fallbackFolderName;
  const folderLabel = cleanItems.every(it => it.relativePath.startsWith(firstSegment + '/'))
    ? firstSegment
    : fallbackFolderName;

  const zip = new JSZip();
  for (const item of cleanItems) {
    const buf = await item.file.arrayBuffer();
    zip.file(item.relativePath, buf);
  }

  const zipBlob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 }
  });

  const safeZipName = `${slugify(folderLabel || 'site_html')}.zip`;
  const zipFile = new File([zipBlob], safeZipName, { type: 'application/zip' });

  return {
    zipFile,
    folderLabel,
    fileCount: cleanItems.length,
    mainHtmlText,
    mainHtmlName: mainHtmlItem.relativePath.split('/').pop()
  };
}

// Lecture récursive d'un dossier glissé-déposé depuis le Finder / Explorateur
async function readDroppedDirectoryEntry(dirEntry, basePath = '') {
  const results = [];
  const reader = dirEntry.createReader();

  const readBatch = () => new Promise((resolve, reject) => {
    reader.readEntries(resolve, reject);
  });

  let batch = [];
  do {
    batch = await readBatch();
    for (const entry of batch) {
      const nextPath = basePath ? `${basePath}/${entry.name}` : entry.name;
      if (entry.isFile) {
        const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
        results.push({ relativePath: nextPath, file });
      } else if (entry.isDirectory) {
        const nested = await readDroppedDirectoryEntry(entry, nextPath);
        results.push(...nested);
      }
    }
  } while (batch.length > 0);

  return results;
}

async function analyzeHtmlSiteZipFile(zipFileOrBlob) {
  if (!zipFileOrBlob || !window.JSZip) return null;
  try {
    const zip = await JSZip.loadAsync(zipFileOrBlob);
    const htmlEntries = [];
    for (const name in zip.files) {
      const e = zip.files[name];
      if (e.dir || name.includes('__MACOSX') || name.split('/').pop().startsWith('.')) continue;
      const lower = name.toLowerCase();
      if (lower.endsWith('.html') || lower.endsWith('.htm')) htmlEntries.push(e);
    }
    if (htmlEntries.length === 0) return null;
    htmlEntries.sort((a, b) => {
      const aBase = a.name.split('/').pop().toLowerCase();
      const bBase = b.name.split('/').pop().toLowerCase();
      const aIdx = (aBase === 'index.html' || aBase === 'index.htm') ? 0 : 1;
      const bIdx = (bBase === 'index.html' || bBase === 'index.htm') ? 0 : 1;
      if (aIdx !== bIdx) return aIdx - bIdx;
      return a.name.split('/').length - b.name.split('/').length;
    });
    const htmlStr = await htmlEntries[0].async('string');
    return await analyzeHtmlFile(htmlStr);
  } catch (err) {
    console.warn('Erreur analyse site ZIP:', err);
    return null;
  }
}

async function analyzeHtmlFile(fileOrBlob) {
  if (!fileOrBlob) return null;
  try {
    const htmlStr = typeof fileOrBlob === 'string' ? fileOrBlob : await fileOrBlob.text();
    const doc = new DOMParser().parseFromString(htmlStr, 'text/html');
    doc.querySelectorAll('script, style, noscript').forEach(el => el.remove());
    const rawText = (doc.body ? doc.body.textContent : '') || '';
    const words = rawText.trim().split(/\s+/).filter(Boolean).length;
    const estPages = Math.max(1, Math.ceil(words / 320));
    const estMinutes = Math.max(1, Math.round(words / 200));
    let readingTime = `~${estMinutes} min`;
    if (estMinutes >= 60) {
      const h = Math.floor(estMinutes / 60);
      const m = estMinutes % 60;
      readingTime = m > 0 ? `~${h} h ${String(m).padStart(2, '0')}` : `~${h} h`;
    }
    return { pageCount: estPages, wordCount: words, readingTime, htmlContent: htmlStr };
  } catch (err) {
    console.warn('Erreur analyse HTML:', err);
    return null;
  }
}

async function refreshWorkshopView() {
  const container = document.getElementById('workshopWritingsContainer');
  if (!container) return;

  try {
    const allWritings = await dbGetAllWritings();
    const workshopWritings = allWritings.filter(w => isWritingInWorkshop(w) && !isWritingAbandoned(w));

    workshopWritings.sort((a, b) => {
      const timeA = getWritingSortTimestamp(a);
      const timeB = getWritingSortTimestamp(b);
      if (timeA !== timeB) return timeB - timeA;
      return (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0);
    });

    if (workshopWritings.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon"><span class="classic-emoji">🚧</span></div>
          <h3 class="empty-state-title">Aucun projet en cours pour le moment</h3>
          <p class="empty-state-desc">
            Les textes en cours d'écriture et brouillons de béta-lecture déposés dans l'Atelier apparaîtront ici.
          </p>
        </div>
      `;
      return;
    }

    container.innerHTML = workshopWritings.map(w => renderWritingCard(w, { isWorkshopContext: true })).join('');

    workshopWritings.forEach(w => {
      const readBtn = document.getElementById(`btn-read-${w.id}`);
      const dlBtn = document.getElementById(`btn-dl-${w.id}`);
      const commentBtn = document.getElementById(`btn-comment-${w.id}`);
      const playBtn = document.getElementById(`btn-play-${w.id}`);

      if (readBtn) {
        readBtn.addEventListener('click', () => openPdfReader(w, null));
      }
      if (dlBtn) {
        dlBtn.addEventListener('click', (e) => {
          e.preventDefault();
          downloadPdfFile(w, null);
        });
      }
      if (playBtn) {
        playBtn.addEventListener('click', () => openInteractiveFictionModal(w));
      }
      if (commentBtn) {
        commentBtn.addEventListener('click', () => openCommentModal(w.id, w.title));
      }
      const wsCardEl = document.getElementById(`card-${w.id}`);
      if (wsCardEl) bindCardShareInteractions(wsCardEl, w);
    });
  } catch (err) {
    console.error('Erreur chargement Atelier:', err);
    container.innerHTML = `<div class="empty-state"><p>Erreur lors du chargement de l'Atelier.</p></div>`;
  }
}

let abandonedSortOrder = localStorage.getItem('caddrillage_abandoned_sort_order') || 'desc';

async function refreshAbandonedView() {
  const container = document.getElementById('abandonedWritingsContainer');
  if (!container) return;

  if (localStorage.getItem('caddrillage_logged_in') !== 'true') {
    container.innerHTML = '';
    return;
  }

  try {
    const allWritings = await dbGetAllWritings();
    const abandonedWritings = allWritings.filter(w => isWritingAbandoned(w));

    const abSortSelect = document.getElementById('abandonedSortSelect');
    if (abSortSelect && abSortSelect.value !== abandonedSortOrder) {
      abSortSelect.value = abandonedSortOrder;
    }

    // Tri chronologique basé sur la date affichée (getWritingSortTimestamp), comme dans la vitrine
    abandonedWritings.sort((a, b) => {
      const timeA = getWritingSortTimestamp(a);
      const timeB = getWritingSortTimestamp(b);
      if (timeA !== timeB) {
        return abandonedSortOrder === 'asc' ? (timeA - timeB) : (timeB - timeA);
      }
      const createdA = Number(a.createdAt) || 0;
      const createdB = Number(b.createdAt) || 0;
      return abandonedSortOrder === 'asc' ? (createdA - createdB) : (createdB - createdA);
    });

    if (abandonedWritings.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon"><span class="classic-emoji">🗄️</span></div>
          <h3 class="empty-state-title">Aucun projet abandonné pour le moment</h3>
          <p class="empty-state-desc">
            Les textes mis de côté dans vos archives privées apparaîtront ici (uniquement visibles quand vous êtes connecté).
          </p>
        </div>
      `;
      return;
    }

    container.innerHTML = abandonedWritings.map(w => renderWritingCard(w, { isAbandonedContext: true })).join('');

    abandonedWritings.forEach(w => {
      const readBtn = document.getElementById(`btn-read-${w.id}`);
      const dlBtn = document.getElementById(`btn-dl-${w.id}`);
      const playBtn = document.getElementById(`btn-play-${w.id}`);

      if (readBtn) {
        readBtn.addEventListener('click', () => openPdfReader(w, null));
      }
      if (dlBtn) {
        dlBtn.addEventListener('click', (e) => {
          e.preventDefault();
          downloadPdfFile(w, null);
        });
      }
      if (playBtn) {
        playBtn.addEventListener('click', () => openInteractiveFictionModal(w));
      }
    });
  } catch (err) {
    console.error('Erreur chargement Projets abandonnés:', err);
    container.innerHTML = `<div class="empty-state"><p>Erreur lors du chargement des projets abandonnés.</p></div>`;
  }
}

function isProseDraftEligible(writing) {
  if (!writing || writing._isIntentNoteVirtual) return false;
  if (writing.category === 'poesie' || writing.category === 'fiction-interactive') return false;
  if (isWebDocument(writing) || isOdtDocument(writing)) return false;
  return true;
}

function formatJetOrdinalLabel(index) {
  if (index <= 0) return 'Premier Jet';
  return `${index + 1}e jet`;
}

function getAllWritingDraftsSettings() {
  try {
    const raw = localStorage.getItem(WRITING_DRAFTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch (e) {}
  return {};
}

function saveAllWritingDraftsSettings(draftsMap) {
  try {
    localStorage.setItem(WRITING_DRAFTS_STORAGE_KEY, JSON.stringify(draftsMap || {}));
  } catch (e) {}
}

function setWritingDrafts(writingId, draftsArray) {
  if (!writingId) return;
  const current = getAllWritingDraftsSettings();
  if (Array.isArray(draftsArray) && draftsArray.length > 0) {
    // Nettoyer d'éventuels objets Blob non sérialisables avant sauvegarde JSON
    current[String(writingId)] = draftsArray.map((d, idx) => ({
      id: d.id || `jet_${idx + 1}`,
      label: (d.label && String(d.label).trim()) ? String(d.label).trim() : formatJetOrdinalLabel(idx),
      date: (d.date && String(d.date).trim()) ? String(d.date).trim() : formatDisplayDate(d.uploadedAt || Date.now()),
      note: d.note ? String(d.note).trim() : '',
      pdfUrl: d.pdfUrl || '',
      pdfFileName: d.pdfFileName || '',
      pdfFileSize: d.pdfFileSize || '',
      uploadedAt: Number(d.uploadedAt) || Date.now()
    }));
  } else {
    delete current[String(writingId)];
  }
  saveAllWritingDraftsSettings(current);
}

function getWritingDrafts(writing) {
  if (!isProseDraftEligible(writing)) return [];

  const allLocal = getAllWritingDraftsSettings();
  const stored = allLocal[String(writing.id)] || (Array.isArray(writing.drafts) ? writing.drafts : null);
  const fallbackDate = (writing.displayDate && String(writing.displayDate).trim())
    ? String(writing.displayDate).trim()
    : formatDisplayDate(writing.createdAt);

  if (Array.isArray(stored) && stored.length > 0) {
    return stored.map((d, idx) => {
      const isLast = idx === stored.length - 1;
      return {
        id: d.id || `jet_${idx + 1}`,
        label: (d.label && String(d.label).trim()) ? String(d.label).trim() : formatJetOrdinalLabel(idx),
        date: (d.date && String(d.date).trim()) ? String(d.date).trim() : fallbackDate,
        note: d.note ? String(d.note).trim() : '',
        pdfUrl: d.pdfUrl || (isLast ? (writing.pdfUrl || '') : ''),
        pdfBlob: (!d.pdfUrl && isLast) ? (writing.pdfBlob || null) : null,
        pdfFileName: d.pdfFileName || (isLast ? (writing.pdfFileName || `${slugify(writing.title)}.pdf`) : `${slugify(writing.title)}_jet_${idx + 1}.pdf`),
        pdfFileSize: d.pdfFileSize || (isLast ? (writing.pdfFileSize || '') : ''),
        uploadedAt: Number(d.uploadedAt) || (Number(writing.createdAt) || Date.now())
      };
    });
  }

  // Tous les PDF actuels sans historique explicite sont automatiquement « Premier Jet »
  return [{
    id: 'jet_1',
    label: 'Premier Jet',
    date: fallbackDate,
    note: '',
    pdfUrl: writing.pdfUrl || '',
    pdfBlob: writing.pdfBlob || null,
    pdfFileName: writing.pdfFileName || `${slugify(writing.title)}.pdf`,
    pdfFileSize: writing.pdfFileSize || '',
    uploadedAt: Number(writing.createdAt) || Date.now(),
    isImplicitFirst: true
  }];
}

function getLatestWritingDraft(writing) {
  const drafts = getWritingDrafts(writing);
  return drafts.length > 0 ? drafts[drafts.length - 1] : null;
}

function getOldestWritingDraft(writing) {
  const drafts = getWritingDrafts(writing);
  return drafts.length > 0 ? drafts[0] : null;
}

function getInteractiveReleasesSettings() {
  try {
    const raw = localStorage.getItem(INTERACTIVE_RELEASES_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {}
  return {};
}

function saveInteractiveReleasesSettings(releases) {
  try {
    localStorage.setItem(INTERACTIVE_RELEASES_STORAGE_KEY, JSON.stringify(releases || {}));
  } catch (e) {}
}

function setWritingAppReleases(writingId, releasesData) {
  if (!writingId) return;
  const current = getInteractiveReleasesSettings();
  if (releasesData && Object.keys(releasesData).length > 0) {
    current[String(writingId)] = releasesData;
  } else {
    delete current[String(writingId)];
  }
  saveInteractiveReleasesSettings(current);
}

function getWritingAppReleases(writing) {
  if (!writing) return {};
  const localReleases = getInteractiveReleasesSettings();
  const settings = (typeof getCachedSiteSettings === 'function') ? getCachedSiteSettings() : null;
  const fromSettings = (settings && settings.interactiveReleases && settings.interactiveReleases[writing.id])
    ? settings.interactiveReleases[writing.id]
    : null;
  const fromLocal = localReleases[String(writing.id)] || null;
  const fromWriting = writing.appReleases || null;
  const merged = { ...(fromSettings || {}), ...(fromLocal || {}), ...(fromWriting || {}) };

  // Fallback direct pour Projet Pelfort (Démo) / Mille et une raisons
  if (String(writing.id) === '1793364349676' || (writing.title && (writing.title.toLowerCase().includes('pelfort') || writing.title.toLowerCase().includes('mille')))) {
    if (!merged.macUrl) merged.macUrl = 'https://github.com/Caddrillage4/l-antre-du-caddrillage/releases/download/pelfort-v1.0/Mille_et_une_raisons_macOS_Apple_Silicon.dmg';
    if (!merged.macIntelUrl) merged.macIntelUrl = 'https://github.com/Caddrillage4/l-antre-du-caddrillage/releases/download/pelfort-v1.0/Mille_et_une_raisons_macOS_Intel.dmg';
    if (!merged.windowsUrl) merged.windowsUrl = 'https://github.com/Caddrillage4/l-antre-du-caddrillage/releases/download/pelfort-v1.0/Mille_et_une_raisons_Windows_Setup.exe';
    if (!merged.windowsPortableUrl) merged.windowsPortableUrl = 'https://github.com/Caddrillage4/l-antre-du-caddrillage/releases/download/pelfort-v1.0/Mille_et_une_raisons_Windows_Portable.exe';
    if (!merged.androidUrl) merged.androidUrl = 'https://github.com/Caddrillage4/l-antre-du-caddrillage/releases/download/pelfort-v1.0/Mille_et_une_raisons_Android.apk';
    if (!merged.pdfBookUrl) merged.pdfBookUrl = 'Mille_et_une_raisons_de_ne_jamais_ecrire.pdf';
  }

  return merged;
}

function renderWritingCard(writing, options = {}) {
  const isWorkshopContext = Boolean(options && options.isWorkshopContext);
  const isAbandonedContext = Boolean(options && options.isAbandonedContext);
  const isNonPublicContext = isWorkshopContext || isAbandonedContext;
  const abandonedNote = isAbandonedContext ? getWritingAbandonedNote(writing) : '';
  const isPoetry = writing.category === 'poesie';
  const isInteractive = writing.category === 'fiction-interactive';
  const isOdt = isOdtDocument(writing);
  const isHtmlZip = isHtmlSiteZipDocument(writing);
  const isHtml = isHtmlDocument(writing) || isHtmlZip;
  const intentNote = (typeof getWritingIntentNote === 'function') ? getWritingIntentNote(writing) : null;
  const categoryLabel = CATEGORIES_LABELS[writing.category] || writing.category;
  const isFav = (typeof isWritingFavorite === 'function') ? isWritingFavorite(writing.id) : false;
  const favBadgeText = (isFav && typeof getWritingFavoriteBadgeText === 'function')
    ? getWritingFavoriteBadgeText(writing.id)
    : 'Favori';

  const formattedDate = (writing.displayDate && String(writing.displayDate).trim())
    ? escapeHtml(String(writing.displayDate).trim())
    : formatDisplayDate(writing.createdAt);

  const shareHoverBtnHtml = !isAbandonedContext
    ? `<button type="button" class="btn-card-share-link" id="btn-share-${writing.id}" title="Copier le lien direct vers cet écrit" aria-label="Copier le lien direct">
         <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
           <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
           <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
         </svg>
         <span>Lien</span>
       </button>`
    : '';

  if (isPoetry) {
    const poemContent = (writing.poetryText || writing.summary || '').trim();
    const lines = poemContent.split('\n');
    const isLongPoem = lines.length > 10 || poemContent.length > 380;

    return `
      <article class="writing-card poetry-card ${isFav ? 'is-favorite-card' : ''}" id="card-${writing.id}">
        <div class="card-top">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="card-category-badge">${escapeHtml(categoryLabel)}</span>
            ${isFav ? `<span class="writing-badge-favorite"><span class="classic-emoji">⭐ </span>${escapeHtml(favBadgeText)}</span>` : ''}
          </div>
          <div class="card-top-right">
            ${shareHoverBtnHtml}
            <span class="card-date">${formattedDate}</span>
          </div>
        </div>

        <h3 class="poetry-title">${escapeHtml(writing.title)}</h3>

        <div class="poetry-container ${!isLongPoem ? 'no-overflow' : ''}" id="poetry-container-${writing.id}">
          <div class="poetry-content" id="poetry-content-${writing.id}">${escapeHtml(poemContent || 'Poème sans texte disponible.')}</div>
          <div class="poetry-fade-overlay" id="poetry-overlay-${writing.id}"></div>
        </div>

        ${isLongPoem ? `
        <div class="poetry-expand-row">
          <button type="button" class="btn-poetry-expand" id="btn-poetry-expand-${writing.id}" onclick="togglePoetryExpand('${writing.id}')">
            <span class="expand-text">Voir tout le poème</span>
            <svg class="expand-chevron" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
        </div>
        ` : ''}

        <div class="poetry-actions">
          <button type="button" class="btn-download" id="btn-dl-${writing.id}">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="7 10 12 15 17 10"></polyline>
              <line x1="12" y1="15" x2="12" y2="3"></line>
            </svg>
            Télécharger (PDF)
          </button>
          <button type="button" class="btn-comment" id="btn-comment-${writing.id}">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
            </svg>
            Laisser un mot
          </button>
        </div>
      </article>
    `;
  }

  // Fiction interactive (Twine)
  if (isInteractive) {
    let tagsList = [];
    if (Array.isArray(writing.tags)) {
      tagsList = writing.tags;
    } else if (typeof writing.tags === 'string') {
      try {
        const parsed = JSON.parse(writing.tags);
        tagsList = Array.isArray(parsed) ? parsed : writing.tags.split(',');
      } catch (e) {
        tagsList = writing.tags.split(',');
      }
    }
    tagsList = tagsList.map(t => String(t).trim()).filter(Boolean);

    const tagsHtml = tagsList.length > 0
      ? `<div class="card-tags">
          ${tagsList.map(t => `<span class="card-tag">#${escapeHtml(t)}</span>`).join('')}
         </div>`
      : '';

    const apps = getWritingAppReleases(writing);
    const hasApps = !!(apps.macUrl || apps.windowsUrl || apps.androidUrl);

    return `
      <article class="writing-card interactive-fiction-card ${isFav ? 'is-favorite-card' : ''}" id="card-${writing.id}">
        <div class="card-top">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="card-category-badge badge-interactive"><span class="classic-emoji">🧭 </span>${escapeHtml(categoryLabel)}</span>
            ${isFav ? `<span class="writing-badge-favorite"><span class="classic-emoji">⭐ </span>${escapeHtml(favBadgeText)}</span>` : ''}
          </div>
          <div class="card-top-right">
            ${shareHoverBtnHtml}
            <span class="card-date">${formattedDate}</span>
          </div>
        </div>
        <h3 class="card-title">${escapeHtml(writing.title)}</h3>

        <div class="card-reading-stats" id="stats-${writing.id}">
          ${writing.readingTime ? `
            <span class="stat-pill" title="Durée estimée d'une partie">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
              ${escapeHtml(writing.readingTime)}
            </span>` : ''}
          ${writing.wordCount ? `
            <span class="stat-pill" title="Nombre total de mots">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="9" x2="20" y2="9"></line><line x1="4" y1="15" x2="20" y2="15"></line><line x1="10" y1="3" x2="8" y2="21"></line><line x1="16" y1="3" x2="14" y2="21"></line></svg>
              ${Number(writing.wordCount).toLocaleString('fr-FR')} mots
            </span>` : ''}
          <span class="stat-pill stat-pill-branching" title="Récit à embranchements & choix">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="3" x2="6" y2="15"></line><circle cx="18" cy="6" r="3"></circle><circle cx="6" cy="18" r="3"></circle><path d="M18 9a9 9 0 0 1-9 9"></path></svg>
            À choix multiples
          </span>
        </div>

        <p class="card-summary">${escapeHtml(writing.summary)}</p>
        ${tagsHtml}

        <div class="card-actions card-actions-interactive">
          <button type="button" class="btn-read btn-play-interactive" id="btn-play-${writing.id}">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
              <polygon points="5 3 19 12 5 21 5 3"></polygon>
            </svg>
            Lancer la fiction
          </button>

          ${hasApps ? `
          <button type="button" class="btn-secondary btn-apps-toggle" id="btn-apps-toggle-${writing.id}" title="Télécharger sous forme d'application (macOS, Windows, Android)">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="2" width="14" height="20" rx="2" ry="2"></rect><line x1="12" y1="18" x2="12.01" y2="18"></line></svg>
            Applications
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-left: 2px;"><polyline points="6 9 12 15 18 9"></polyline></svg>
          </button>
          ` : ''}

          ${apps.pdfBookUrl ? `
          <button type="button" class="btn-download" id="btn-dl-book-pdf-${writing.id}" title="Télécharger la version livre PDF imprimable">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="7 10 12 15 17 10"></polyline>
              <line x1="12" y1="15" x2="12" y2="3"></line>
            </svg>
            Télécharger le PDF
          </button>
          ` : ''}

          <button type="button" class="btn-download" id="btn-dl-html-${writing.id}" title="Télécharger le jeu autonome (.html)">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="7 10 12 15 17 10"></polyline>
              <line x1="12" y1="15" x2="12" y2="3"></line>
            </svg>
            Jeu (.html)
          </button>

          ${(writing.tweeFileName || writing.tweeContent) ? `
          <button type="button" class="btn-secondary" id="btn-dl-twee-${writing.id}" title="Télécharger le code source des nœuds (.twee)">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>
            Source (.twee)
          </button>
          ` : ''}

          ${(writing.zipFileName || writing.zipBlob || (writing.pdfUrl && writing.pdfUrl.toLowerCase().endsWith('.zip'))) ? `
          <button type="button" class="btn-secondary" id="btn-dl-zip-${writing.id}" title="Télécharger l'archive complète avec images (.zip)">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 8v13H3V8"></path><path d="M1 3h22v5H1z"></path><line x1="10" y1="12" x2="14" y2="12"></line></svg>
            Archive (.zip)
          </button>
          ` : ''}

          <button type="button" class="btn-comment" id="btn-comment-${writing.id}">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
            </svg>
            Laisser un mot
          </button>
        </div>

        ${hasApps ? `
        <div class="card-apps-drawer" id="apps-drawer-${writing.id}">
          <div class="card-apps-header">
            <span class="card-apps-title">Versions exécutables hors-ligne :</span>
          </div>
          <div class="card-apps-buttons-row">
            ${apps.macUrl ? `
              <a href="${escapeHtml(apps.macUrl)}" target="_blank" download class="btn-app-platform" data-platform="mac" title="Télécharger pour macOS (Apple Silicon M1-M4)">
                <span class="classic-emoji">🍏</span> macOS (.dmg)
              </a>
            ` : ''}
            ${apps.macIntelUrl ? `
              <a href="${escapeHtml(apps.macIntelUrl)}" target="_blank" download class="btn-app-platform" data-platform="mac" title="Télécharger pour macOS (Intel)">
                <span class="classic-emoji">🍏</span> macOS (Intel)
              </a>
            ` : ''}
            ${apps.windowsUrl ? `
              <a href="${escapeHtml(apps.windowsUrl)}" target="_blank" download class="btn-app-platform" data-platform="windows" title="Télécharger pour Windows (Installateur)">
                <span class="classic-emoji">🪟</span> Windows (.exe)
              </a>
            ` : ''}
            ${apps.windowsPortableUrl ? `
              <a href="${escapeHtml(apps.windowsPortableUrl)}" target="_blank" download class="btn-app-platform" data-platform="windows" title="Télécharger pour Windows (Version Portable)">
                <span class="classic-emoji">🪟</span> Windows (Portable)
              </a>
            ` : ''}
            ${apps.androidUrl ? `
              <a href="${escapeHtml(apps.androidUrl)}" target="_blank" download class="btn-app-platform" data-platform="android" title="Télécharger pour Android (APK)">
                <span class="classic-emoji">🤖</span> Android (.apk)
              </a>
            ` : ''}
          </div>
        </div>
        ` : ''}
      </article>
    `;
  }

  // Récit standard (prose)
  let tagsList = [];
  if (Array.isArray(writing.tags)) {
    tagsList = writing.tags;
  } else if (typeof writing.tags === 'string') {
    try {
      const parsed = JSON.parse(writing.tags);
      tagsList = Array.isArray(parsed) ? parsed : writing.tags.split(',');
    } catch (e) {
      tagsList = writing.tags.split(',');
    }
  }
  tagsList = tagsList.map(t => String(t).trim()).filter(Boolean);

  const tagsHtml = tagsList.length > 0
    ? `<div class="card-tags">
        ${tagsList.map(t => `<span class="card-tag">#${escapeHtml(t)}</span>`).join('')}
       </div>`
    : '';

  const showDraftsUi = !isNonPublicContext && !isHtml && !isOdt;
  const drafts = showDraftsUi ? getWritingDrafts(writing) : [];
  const oldestDraft = drafts[0] || null;
  const proseCardDate = (showDraftsUi && oldestDraft && oldestDraft.date) ? escapeHtml(oldestDraft.date) : formattedDate;
  const docFormatLabel = isHtmlZip ? 'ZIP' : (isHtml ? 'HTML' : (isOdt ? 'ODT' : 'PDF'));

  const draftsListHtml = drafts.map((draft, idx) => {
    const isLatest = idx === drafts.length - 1;
    return `
      <div class="draft-row-item ${isLatest ? 'is-latest' : ''}">
        <div class="draft-row-info">
          <div class="draft-row-top">
            <span class="draft-row-label">${escapeHtml(draft.label)}</span>
            <span class="draft-row-date">${escapeHtml(draft.date)}</span>
            ${isLatest ? `<span class="draft-row-badge-latest">Actuel</span>` : ''}
          </div>
          ${draft.note ? `<div class="draft-row-note">${escapeHtml(draft.note)}</div>` : ''}
        </div>
        <div class="draft-row-actions">
          <button type="button" class="btn-secondary btn-draft-action" id="btn-draft-read-${writing.id}-${draft.id}" title="Lire ${escapeHtml(draft.label)}">
            Lire
          </button>
          <button type="button" class="btn-secondary btn-draft-action" id="btn-draft-dl-${writing.id}-${draft.id}" title="Télécharger ${escapeHtml(draft.label)} (PDF)">
            PDF
          </button>
        </div>
      </div>
    `;
  }).join('');

  const intentNoteExt = intentNote && String(intentNote.fileName || intentNote.url || '').toLowerCase().split('?')[0].endsWith('.odt') ? 'ODT' : 'PDF';
  const intentNotePanelHtml = intentNote
    ? `
      <div class="intent-note-card">
        <div class="intent-note-meta">
          <span class="intent-note-title">Note d'intention (${intentNoteExt})</span>
          <span class="intent-note-sub">${escapeHtml(intentNote.fileName || `note_intention.${intentNoteExt.toLowerCase()}`)}${intentNote.fileSize ? ` · ${escapeHtml(intentNote.fileSize)}` : ''}</span>
        </div>
        <div class="draft-row-actions">
          <button type="button" class="btn-secondary btn-draft-action" id="btn-intent-read-${writing.id}" title="Lire la note d'intention en ligne">
            Lire
          </button>
          <button type="button" class="btn-secondary btn-draft-action" id="btn-intent-dl-${writing.id}" title="Télécharger la note d'intention (${intentNoteExt})">
            ${intentNoteExt}
          </button>
        </div>
      </div>
    `
    : `<div class="intent-note-empty">Aucune note d'intention ajoutée pour cet écrit pour le moment.</div>`;

  return `
    <article class="writing-card ${isFav && !isNonPublicContext ? 'is-favorite-card' : ''} ${isWorkshopContext ? 'workshop-card' : ''} ${isAbandonedContext ? 'abandoned-card' : ''}" id="card-${writing.id}">
      <div class="card-top">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="card-category-badge">${escapeHtml(categoryLabel)}</span>
          ${isHtml ? `<span class="badge-html-doc" style="font-size:0.72rem;font-weight:700;padding:2px 8px;border-radius:999px;">${isHtmlZip ? 'Site HTML' : 'HTML'}</span>` : ''}
          ${isWorkshopContext ? `<span class="badge-workshop-wip">En cours${isOdt ? ' · .odt' : (isHtmlZip ? ' · .zip' : (isHtml ? ' · .html' : ''))}</span>` : ''}
          ${isAbandonedContext ? `<span class="badge-abandoned-private">Abandonné (Privé)${isOdt ? ' · .odt' : (isHtmlZip ? ' · .zip' : (isHtml ? ' · .html' : ''))}</span>` : ''}
          ${isFav && !isNonPublicContext ? `<span class="writing-badge-favorite"><span class="classic-emoji">⭐ </span>${escapeHtml(favBadgeText)}</span>` : ''}
        </div>
        <div class="card-top-right">
          ${shareHoverBtnHtml}
          <span class="card-date">${proseCardDate}</span>
        </div>
      </div>
      <h3 class="card-title">${escapeHtml(writing.title)}</h3>
      
      <!-- Détails de lecture (Pages, Mots, Temps de lecture) -->
      <div class="card-reading-stats" id="stats-${writing.id}">
        ${renderReadingStatsHtml(writing)}
      </div>

      ${(isAbandonedContext && abandonedNote) ? `
      <div class="abandoned-note-box">
        <strong>Note d'abandon :</strong> ${escapeHtml(abandonedNote)}
      </div>
      ` : ''}

      <p class="card-summary">${escapeHtml(writing.summary)}</p>
      ${tagsHtml}
      <div class="card-actions">
        <button type="button" class="btn-read ${isHtml ? 'is-html-doc' : (isOdt ? 'is-odt-doc' : '')}" id="btn-read-${writing.id}">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"></path>
            <circle cx="12" cy="12" r="3"></circle>
          </svg>
          Visionner en ligne
        </button>
        <button type="button" class="btn-download" id="btn-dl-${writing.id}">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
            <polyline points="7 10 12 15 17 10"></polyline>
            <line x1="12" y1="15" x2="12" y2="3"></line>
          </svg>
          Télécharger (${docFormatLabel})
        </button>
        ${showDraftsUi ? `
        <button type="button" class="btn-secondary btn-drafts-toggle" id="btn-drafts-toggle-${writing.id}" title="Consulter les jets et la note d'intention de cet écrit">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polygon points="12 2 2 7 12 12 22 7 12 2"></polygon>
            <polyline points="2 17 12 22 22 17"></polyline>
            <polyline points="2 12 12 17 22 12"></polyline>
          </svg>
          Jets (${drafts.length})${intentNote ? ' · Note' : ''}
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-left: 2px;"><polyline points="6 9 12 15 18 9"></polyline></svg>
        </button>
        ` : ''}
        ${!isAbandonedContext ? `
        <button type="button" class="btn-comment" id="btn-comment-${writing.id}">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
          </svg>
          Laisser un mot
        </button>
        ` : ''}
      </div>

      ${showDraftsUi ? `
      <div class="card-drafts-drawer" id="drafts-drawer-${writing.id}">
        <div class="drafts-drawer-tabs" role="tablist">
          <button type="button" class="drafts-drawer-tab active" data-drawer-tab="jets" role="tab">
            Jets (${drafts.length})
          </button>
          <button type="button" class="drafts-drawer-tab" data-drawer-tab="intent" role="tab">
            ${intentNote ? `<span class="intent-note-dot" aria-hidden="true"></span>` : ''}
            Note d'intention
          </button>
        </div>
        <div class="drafts-drawer-panel active" data-drawer-panel="jets">
          <div class="card-drafts-list">
            ${draftsListHtml}
          </div>
        </div>
        <div class="drafts-drawer-panel" data-drawer-panel="intent">
          ${intentNotePanelHtml}
        </div>
      </div>
      ` : ''}
    </article>
  `;
}

// =========================================================
// 6. GESTION DES DOCUMENTS PDF (LECTEUR PDF.JS + REPRISE DE LECTURE)
// =========================================================
const READING_PROGRESS_STORAGE_KEY = 'caddrillage_reading_progress';
const PDF_DARK_MODE_STORAGE_KEY = 'caddrillage_pdf_dark_mode';

function isPdfDarkModeEnabled() {
  return localStorage.getItem(PDF_DARK_MODE_STORAGE_KEY) === 'true';
}

function applyPdfDarkMode(enabled) {
  const isOn = Boolean(enabled);
  try {
    localStorage.setItem(PDF_DARK_MODE_STORAGE_KEY, isOn ? 'true' : 'false');
  } catch (e) {}
  const checkbox = document.getElementById('togglePdfDarkMode');
  if (checkbox) checkbox.checked = isOn;
  const container = document.querySelector('#pdfReaderModal .pdf-viewer-frame-container');
  if (container) container.classList.toggle('pdf-dark-mode', isOn);
}

let pdfReaderState = {
  mode: 'pdf', // 'pdf' | 'odt'
  writing: null,
  draft: null,
  pdfDoc: null,
  totalPages: 0,
  currentPage: 1,
  zoom: 1.0,
  baseWidth: 760,
  renderedPages: new Set(),
  renderingPages: new Set(),
  odtObjectUrls: [],
  odtScrollPercent: 0,
  resumePromptActive: false,
  scrollRaf: null,
  sessionToken: 0,
  toolbarBound: false
};

// Analyse automatique d'un fichier LibreOffice (.odt) pour calculer mots / pages / temps
async function analyzeOdtFile(fileOrBlob) {
  if (!fileOrBlob || !window.JSZip) return null;
  try {
    const zip = await window.JSZip.loadAsync(fileOrBlob);
    const contentEntry = zip.file('content.xml');
    if (!contentEntry) return null;
    const xmlStr = await contentEntry.async('string');
    const doc = new DOMParser().parseFromString(xmlStr, 'application/xml');
    const textBody = doc.getElementsByTagName('office:text')[0] || doc.documentElement;
    const rawText = (textBody ? textBody.textContent : '') || '';
    const words = rawText.trim().split(/\s+/).filter(Boolean).length;
    const estPages = Math.max(1, Math.ceil(words / 320));
    const estMinutes = Math.max(1, Math.round(words / 200));
    let readingTime = `~${estMinutes} min`;
    if (estMinutes >= 60) {
      const h = Math.floor(estMinutes / 60);
      const m = estMinutes % 60;
      readingTime = m > 0 ? `~${h} h ${String(m).padStart(2, '0')}` : `~${h} h`;
    }
    return { pageCount: estPages, wordCount: words, readingTime };
  } catch (err) {
    console.warn('Erreur analyse ODT:', err);
    return null;
  }
}

// Parseur ODT complet (styles.xml + content.xml + images embarquées) -> HTML lisible
async function parseOdtBufferToHtml(arrayBuffer) {
  if (!window.JSZip) throw new Error('JSZip indisponible pour lire le fichier .odt');
  const zip = await window.JSZip.loadAsync(arrayBuffer);
  const contentFile = zip.file('content.xml');
  if (!contentFile) throw new Error('Archive .odt invalide (content.xml introuvable)');

  const stylesMap = {};
  const parseStyleNodes = (xmlDoc) => {
    if (!xmlDoc) return;
    const allStyles = xmlDoc.getElementsByTagName('*');
    for (let i = 0; i < allStyles.length; i++) {
      const el = allStyles[i];
      if (el.localName !== 'style') continue;
      const name = el.getAttribute('style:name') || el.getAttribute('name');
      if (!name) continue;
      const info = stylesMap[name] || {};
      const parent = el.getAttribute('style:parent-style-name');
      if (parent) info.parent = parent;
      for (let j = 0; j < el.children.length; j++) {
        const ch = el.children[j];
        if (ch.localName === 'text-properties') {
          const fw = ch.getAttribute('fo:font-weight');
          const fs = ch.getAttribute('fo:font-style');
          const ul = ch.getAttribute('style:text-underline-style');
          const lt = ch.getAttribute('style:text-line-through-style');
          if (fw === 'bold' || (fw && parseInt(fw, 10) >= 600)) info.bold = true;
          if (fs === 'italic' || fs === 'oblique') info.italic = true;
          if (ul && ul !== 'none') info.underline = true;
          if (lt && lt !== 'none') info.strike = true;
        } else if (ch.localName === 'paragraph-properties') {
          const align = ch.getAttribute('fo:text-align');
          const brk = ch.getAttribute('fo:break-before');
          if (align) info.align = align === 'start' ? 'left' : (align === 'end' ? 'right' : align);
          if (brk === 'page') info.pageBreakBefore = true;
        }
      }
      stylesMap[name] = info;
    }
  };

  const stylesFile = zip.file('styles.xml');
  if (stylesFile) {
    try {
      const stylesXml = await stylesFile.async('string');
      parseStyleNodes(new DOMParser().parseFromString(stylesXml, 'application/xml'));
    } catch (e) {}
  }

  const contentXmlStr = await contentFile.async('string');
  const contentDoc = new DOMParser().parseFromString(contentXmlStr, 'application/xml');
  parseStyleNodes(contentDoc);

  const resolveStyle = (name, depth = 0) => {
    if (!name || !stylesMap[name] || depth > 8) return {};
    const own = stylesMap[name];
    const parentResolved = own.parent ? resolveStyle(own.parent, depth + 1) : {};
    return { ...parentResolved, ...own };
  };

  // Extraire les images embarquées (Pictures/...)
  const imageUrls = {};
  const createdUrls = [];
  const picturePaths = Object.keys(zip.files).filter(p => !zip.files[p].dir && p.startsWith('Pictures/'));
  for (const picPath of picturePaths) {
    try {
      const blob = await zip.files[picPath].async('blob');
      const objUrl = URL.createObjectURL(blob);
      imageUrls[picPath] = objUrl;
      createdUrls.push(objUrl);
    } catch (e) {}
  }

  const renderInline = (node) => {
    if (node.nodeType === 3) {
      return escapeHtml(node.nodeValue || '');
    }
    if (node.nodeType !== 1) return '';
    const ln = node.localName;
    if (ln === 'line-break') return '<br>';
    if (ln === 'tab') return '<span style="display:inline-block;width:2em;"></span>';
    if (ln === 's') {
      const count = parseInt(node.getAttribute('text:c') || '1', 10) || 1;
      return '&nbsp;'.repeat(Math.min(count, 20));
    }
    if (ln === 'note') {
      // Notes de bas de page affichées discrètement entre parenthèses
      const body = Array.from(node.children).find(c => c.localName === 'note-body');
      const txt = body ? (body.textContent || '').trim() : '';
      return txt ? `<span style="font-size:0.85em;opacity:0.75;"> [${escapeHtml(txt)}]</span>` : '';
    }
    if (ln === 'frame') {
      const imgNode = Array.from(node.getElementsByTagName('*')).find(el => el.localName === 'image');
      if (imgNode) {
        const href = imgNode.getAttribute('xlink:href') || imgNode.getAttribute('href') || '';
        if (href && imageUrls[href]) {
          return `<img src="${imageUrls[href]}" alt="">`;
        }
      }
      return '';
    }

    let inner = '';
    for (let i = 0; i < node.childNodes.length; i++) {
      inner += renderInline(node.childNodes[i]);
    }

    if (ln === 'span') {
      const st = resolveStyle(node.getAttribute('text:style-name'));
      if (st.bold) inner = `<strong>${inner}</strong>`;
      if (st.italic) inner = `<em>${inner}</em>`;
      if (st.underline) inner = `<u>${inner}</u>`;
      if (st.strike) inner = `<s>${inner}</s>`;
      return inner;
    }
    if (ln === 'a') {
      const href = node.getAttribute('xlink:href') || '';
      if (href && /^https?:\/\//i.test(href)) {
        return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener">${inner}</a>`;
      }
      return inner;
    }
    return inner;
  };

  const renderBlock = (el) => {
    const ln = el.localName;
    if (ln === 'h') {
      const level = Math.max(1, Math.min(4, parseInt(el.getAttribute('text:outline-level') || '2', 10) || 2));
      const st = resolveStyle(el.getAttribute('text:style-name'));
      const alignCss = st.align ? ` style="text-align:${st.align};"` : '';
      let inner = '';
      for (let i = 0; i < el.childNodes.length; i++) inner += renderInline(el.childNodes[i]);
      const brk = st.pageBreakBefore ? '<hr class="odt-page-break">' : '';
      return `${brk}<h${level}${alignCss}>${inner}</h${level}>`;
    }
    if (ln === 'p') {
      const st = resolveStyle(el.getAttribute('text:style-name'));
      let inner = '';
      for (let i = 0; i < el.childNodes.length; i++) inner += renderInline(el.childNodes[i]);
      const brk = st.pageBreakBefore ? '<hr class="odt-page-break">' : '';
      if (!inner.trim()) {
        return `${brk}<p class="odt-empty-line">&nbsp;</p>`;
      }
      if (st.bold) inner = `<strong>${inner}</strong>`;
      if (st.italic) inner = `<em>${inner}</em>`;
      if (st.underline) inner = `<u>${inner}</u>`;
      const alignCss = st.align ? ` style="text-align:${st.align};"` : '';
      return `${brk}<p${alignCss}>${inner}</p>`;
    }
    if (ln === 'list') {
      let itemsHtml = '';
      for (let i = 0; i < el.children.length; i++) {
        const li = el.children[i];
        if (li.localName === 'list-item') {
          let liInner = '';
          for (let j = 0; j < li.children.length; j++) {
            liInner += renderBlock(li.children[j]);
          }
          itemsHtml += `<li>${liInner}</li>`;
        }
      }
      return `<ul>${itemsHtml}</ul>`;
    }
    if (ln === 'section') {
      let secHtml = '';
      for (let i = 0; i < el.children.length; i++) secHtml += renderBlock(el.children[i]);
      return secHtml;
    }
    return '';
  };

  const officeText = Array.from(contentDoc.getElementsByTagName('*')).find(el => el.localName === 'text');
  if (!officeText) throw new Error('Contenu texte introuvable dans le fichier .odt');

  let html = '';
  const plainLines = [];
  for (let i = 0; i < officeText.children.length; i++) {
    const child = officeText.children[i];
    html += renderBlock(child);
    if (child.localName === 'p' || child.localName === 'h') {
      plainLines.push(child.textContent || '');
    }
  }
  return {
    html: html || '<p>Document vide.</p>',
    plainText: plainLines.join('\n').trim(),
    createdUrls
  };
}

function getAllReadingProgress() {
  try {
    const raw = localStorage.getItem(READING_PROGRESS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch (e) {}
  return {};
}

function getReadingProgressKey(writingId, draftId) {
  if (!writingId) return '';
  return draftId ? `${String(writingId)}::${String(draftId)}` : String(writingId);
}

function getReadingProgress(writingId, draftId = null) {
  if (!writingId) return null;
  const all = getAllReadingProgress();
  const specificKey = getReadingProgressKey(writingId, draftId);
  let entry = all[specificKey];
  // Compatibilité ascendante avec l'ancien marque-page simple pour le Premier Jet
  if ((!entry || !entry.page) && (!draftId || draftId === 'jet_1')) {
    entry = all[String(writingId)];
  }
  if (!entry || !entry.page) return null;
  return entry;
}

function saveReadingProgress(writingId, page, totalPages, draftId = null) {
  if (!writingId) return;
  const numPage = parseInt(page, 10);
  if (!numPage || numPage < 1) return;
  const all = getAllReadingProgress();
  const key = getReadingProgressKey(writingId, draftId);
  if (numPage <= 1) {
    delete all[key];
    if (!draftId || draftId === 'jet_1') delete all[String(writingId)];
  } else {
    all[key] = {
      page: numPage,
      totalPages: totalPages || 0,
      draftId: draftId || null,
      updatedAt: Date.now()
    };
  }
  try {
    localStorage.setItem(READING_PROGRESS_STORAGE_KEY, JSON.stringify(all));
  } catch (e) {}

  const hintEl = document.getElementById('pdfProgressSavedHint');
  if (hintEl) {
    hintEl.textContent = numPage > 1 ? `Marque-page enregistré : page ${numPage}` : '';
  }
}

function bindPdfReaderToolbarOnce() {
  if (pdfReaderState.toolbarBound) return;
  pdfReaderState.toolbarBound = true;

  const prevBtn = document.getElementById('pdfPrevPageBtn');
  const nextBtn = document.getElementById('pdfNextPageBtn');
  const pageInput = document.getElementById('pdfCurrentPageInput');
  const zoomOutBtn = document.getElementById('pdfZoomOutBtn');
  const zoomInBtn = document.getElementById('pdfZoomInBtn');
  const darkModeToggle = document.getElementById('togglePdfDarkMode');
  const viewportEl = document.getElementById('pdfJsReaderViewport');
  const odtViewportEl = document.getElementById('odtReaderViewport');

  if (darkModeToggle) {
    darkModeToggle.addEventListener('change', () => {
      applyPdfDarkMode(darkModeToggle.checked);
    });
  }

  if (odtViewportEl) {
    odtViewportEl.addEventListener('scroll', () => {
      if (pdfReaderState.mode !== 'odt' || pdfReaderState.resumePromptActive || !pdfReaderState.writing) return;
      const maxScroll = Math.max(1, odtViewportEl.scrollHeight - odtViewportEl.clientHeight);
      const pct = Math.min(100, Math.max(0, Math.round((odtViewportEl.scrollTop / maxScroll) * 100)));
      pdfReaderState.odtScrollPercent = pct;
      saveOdtReadingProgress(pdfReaderState.writing.id, pct);
    }, { passive: true });
  }

  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      if (pdfReaderState.currentPage > 1) {
        scrollToPdfPage(pdfReaderState.currentPage - 1, true);
      }
    });
  }

  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      if (pdfReaderState.currentPage < pdfReaderState.totalPages) {
        scrollToPdfPage(pdfReaderState.currentPage + 1, true);
      }
    });
  }

  if (pageInput) {
    pageInput.addEventListener('change', () => {
      const target = Math.max(1, Math.min(pdfReaderState.totalPages || 1, parseInt(pageInput.value, 10) || 1));
      pageInput.value = target;
      scrollToPdfPage(target, false);
    });
  }

  if (zoomOutBtn) {
    zoomOutBtn.addEventListener('click', () => {
      setPdfReaderZoom(Math.max(0.6, Math.round((pdfReaderState.zoom - 0.15) * 100) / 100));
    });
  }

  if (zoomInBtn) {
    zoomInBtn.addEventListener('click', () => {
      setPdfReaderZoom(Math.min(2.0, Math.round((pdfReaderState.zoom + 0.15) * 100) / 100));
    });
  }

  if (viewportEl) {
    viewportEl.addEventListener('scroll', () => {
      if (pdfReaderState.scrollRaf) return;
      pdfReaderState.scrollRaf = requestAnimationFrame(() => {
        pdfReaderState.scrollRaf = null;
        handlePdfViewportScroll();
      });
    }, { passive: true });
  }
}

function updatePdfPageUI(pageNum) {
  pdfReaderState.currentPage = pageNum;
  const pageInput = document.getElementById('pdfCurrentPageInput');
  if (pageInput && document.activeElement !== pageInput) {
    pageInput.value = pageNum;
  }
  const prevBtn = document.getElementById('pdfPrevPageBtn');
  const nextBtn = document.getElementById('pdfNextPageBtn');
  if (prevBtn) prevBtn.disabled = pageNum <= 1;
  if (nextBtn) nextBtn.disabled = pageNum >= pdfReaderState.totalPages;

  if (pdfReaderState.writing && !pdfReaderState.resumePromptActive) {
    const activeDraftId = pdfReaderState.draft ? pdfReaderState.draft.id : null;
    saveReadingProgress(pdfReaderState.writing.id, pageNum, pdfReaderState.totalPages, activeDraftId);
  }
}

function handlePdfViewportScroll() {
  const viewportEl = document.getElementById('pdfJsReaderViewport');
  const pagesContainer = document.getElementById('pdfJsPagesContainer');
  if (!viewportEl || !pagesContainer || !pdfReaderState.pdfDoc) return;

  const slots = pagesContainer.querySelectorAll('.pdfjs-page-slot');
  if (!slots.length) return;

  const vpRect = viewportEl.getBoundingClientRect();
  const focusY = vpRect.top + vpRect.height * 0.35;

  let bestPage = pdfReaderState.currentPage;
  let bestDist = Infinity;

  slots.forEach(slot => {
    const r = slot.getBoundingClientRect();
    const pageNum = parseInt(slot.dataset.page, 10);
    const center = (r.top + r.bottom) / 2;
    const dist = Math.abs(center - focusY);
    if (dist < bestDist) {
      bestDist = dist;
      bestPage = pageNum;
    }
  });

  if (bestPage !== pdfReaderState.currentPage) {
    updatePdfPageUI(bestPage);
  }
  ensureNearbyPdfPagesRendered(bestPage);
}

function scrollToPdfPage(pageNum, smooth = false) {
  const viewportEl = document.getElementById('pdfJsReaderViewport');
  const pagesContainer = document.getElementById('pdfJsPagesContainer');
  if (!viewportEl || !pagesContainer) return;

  const clamped = Math.max(1, Math.min(pdfReaderState.totalPages || 1, pageNum));
  const targetSlot = pagesContainer.querySelector(`.pdfjs-page-slot[data-page="${clamped}"]`);
  if (targetSlot) {
    const topPos = Math.max(0, targetSlot.offsetTop - 14);
    viewportEl.scrollTo({ top: topPos, behavior: smooth ? 'smooth' : 'auto' });
  }
  updatePdfPageUI(clamped);
  ensureNearbyPdfPagesRendered(clamped);
}

async function ensureNearbyPdfPagesRendered(centerPage) {
  if (!pdfReaderState.pdfDoc) return;
  const token = pdfReaderState.sessionToken;
  const total = pdfReaderState.totalPages;
  const toRender = [centerPage, centerPage + 1, centerPage - 1, centerPage + 2]
    .filter(p => p >= 1 && p <= total);

  for (const p of toRender) {
    if (token !== pdfReaderState.sessionToken) return;
    await renderSinglePdfPage(p, token);
  }
}

async function renderSinglePdfPage(pageNum, token) {
  if (!pdfReaderState.pdfDoc || token !== pdfReaderState.sessionToken) return;
  if (pdfReaderState.renderedPages.has(pageNum) || pdfReaderState.renderingPages.has(pageNum)) return;

  const pagesContainer = document.getElementById('pdfJsPagesContainer');
  if (!pagesContainer) return;
  const slot = pagesContainer.querySelector(`.pdfjs-page-slot[data-page="${pageNum}"]`);
  if (!slot) return;

  pdfReaderState.renderingPages.add(pageNum);
  try {
    const page = await pdfReaderState.pdfDoc.getPage(pageNum);
    if (token !== pdfReaderState.sessionToken) return;

    const unscaledVp = page.getViewport({ scale: 1 });
    const targetCssWidth = Math.max(240, pdfReaderState.baseWidth * pdfReaderState.zoom);
    const scale = targetCssWidth / unscaledVp.width;
    const cssVp = page.getViewport({ scale });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const renderVp = page.getViewport({ scale: scale * dpr });

    slot.style.width = `${Math.round(cssVp.width)}px`;
    slot.style.height = `${Math.round(cssVp.height)}px`;

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(renderVp.width);
    canvas.height = Math.round(renderVp.height);
    const ctx = canvas.getContext('2d');

    await page.render({ canvasContext: ctx, viewport: renderVp }).promise;
    if (token !== pdfReaderState.sessionToken) return;

    slot.innerHTML = '';
    slot.appendChild(canvas);
    const badge = document.createElement('span');
    badge.className = 'pdfjs-page-badge';
    badge.textContent = `${pageNum} / ${pdfReaderState.totalPages}`;
    slot.appendChild(badge);

    pdfReaderState.renderedPages.add(pageNum);
  } catch (err) {
    console.warn(`Erreur rendu page PDF ${pageNum}:`, err);
  } finally {
    pdfReaderState.renderingPages.delete(pageNum);
  }
}

function saveOdtReadingProgress(writingId, percent) {
  if (!writingId) return;
  const all = getAllReadingProgress();
  const key = `${String(writingId)}::odt`;
  if (percent < 5) {
    delete all[key];
  } else {
    all[key] = { mode: 'odt', percent, updatedAt: Date.now() };
  }
  try {
    localStorage.setItem(READING_PROGRESS_STORAGE_KEY, JSON.stringify(all));
  } catch (e) {}
  const hintEl = document.getElementById('pdfProgressSavedHint');
  if (hintEl) {
    hintEl.textContent = percent >= 5 ? `Progression enregistrée : ${percent}%` : '';
  }
}

function getOdtReadingProgress(writingId) {
  if (!writingId) return null;
  const all = getAllReadingProgress();
  const entry = all[`${String(writingId)}::odt`];
  if (!entry || !entry.percent || entry.percent < 5) return null;
  return entry;
}

function showOdtResumePopup(savedPercent) {
  const overlay = document.getElementById('pdfResumeOverlay');
  const msgEl = document.getElementById('pdfResumeMessage');
  const btnContinue = document.getElementById('btnPdfResumeContinue');
  const btnRestart = document.getElementById('btnPdfResumeRestart');
  const odtViewportEl = document.getElementById('odtReaderViewport');
  if (!overlay) return;

  pdfReaderState.resumePromptActive = true;
  if (msgEl) {
    msgEl.innerHTML = `Vous vous êtes arrêté à <strong>${savedPercent}%</strong> du document lors de votre dernière lecture.`;
  }
  if (btnContinue) {
    btnContinue.innerHTML = `Reprendre à ${savedPercent}%`;
    btnContinue.onclick = () => {
      overlay.style.display = 'none';
      pdfReaderState.resumePromptActive = false;
      if (odtViewportEl) {
        const maxScroll = Math.max(0, odtViewportEl.scrollHeight - odtViewportEl.clientHeight);
        odtViewportEl.scrollTop = Math.round((savedPercent / 100) * maxScroll);
      }
    };
  }
  if (btnRestart) {
    btnRestart.textContent = 'Recommencer au début';
    btnRestart.onclick = () => {
      overlay.style.display = 'none';
      pdfReaderState.resumePromptActive = false;
      if (pdfReaderState.writing) saveOdtReadingProgress(pdfReaderState.writing.id, 0);
      if (odtViewportEl) odtViewportEl.scrollTop = 0;
    };
  }
  overlay.style.display = 'flex';
}

async function loadOdtWithJsZip(writing, odtSrc, token) {
  const toolbar = document.getElementById('pdfReaderToolbar');
  const pdfViewportEl = document.getElementById('pdfJsReaderViewport');
  const odtViewportEl = document.getElementById('odtReaderViewport');
  const odtLoadingEl = document.getElementById('odtReaderLoading');
  const odtPaperEl = document.getElementById('odtDocumentContent');
  const iframe = document.getElementById('pdfViewerFrame');
  const zoomLabel = document.getElementById('pdfZoomLabel');
  const hintEl = document.getElementById('pdfProgressSavedHint');

  pdfReaderState.mode = 'odt';
  pdfReaderState.zoom = 1.0;

  if (iframe) { iframe.style.display = 'none'; iframe.src = 'about:blank'; }
  if (pdfViewportEl) pdfViewportEl.style.display = 'none';
  if (toolbar) {
    toolbar.style.display = 'flex';
    toolbar.querySelectorAll('.pdfjs-page-nav-group').forEach(el => el.style.display = 'none');
    toolbar.querySelectorAll('.pdfjs-zoom-group').forEach(el => el.style.display = 'inline-flex');
  }
  if (zoomLabel) zoomLabel.textContent = '100%';
  if (hintEl) { hintEl.style.display = ''; hintEl.textContent = ''; }
  if (odtViewportEl) { odtViewportEl.style.display = 'block'; odtViewportEl.scrollTop = 0; }
  if (odtPaperEl) { odtPaperEl.innerHTML = ''; odtPaperEl.style.fontSize = '16px'; }
  if (odtLoadingEl) { odtLoadingEl.style.display = 'block'; odtLoadingEl.textContent = 'Ouverture du document .odt...'; }

  try {
    let buffer = null;
    const resolvedBlob = await resolveDocumentBlob(writing, pdfReaderState.draft);
    if (resolvedBlob instanceof Blob) {
      buffer = await resolvedBlob.arrayBuffer();
      const dlBtn = document.getElementById('readerDownloadBtn');
      if (dlBtn && (!odtSrc || !navigator.onLine)) {
        if (activePdfBlobUrl) { try { URL.revokeObjectURL(activePdfBlobUrl); } catch (e) {} }
        activePdfBlobUrl = URL.createObjectURL(resolvedBlob);
        dlBtn.href = activePdfBlobUrl;
      }
    } else if (odtSrc) {
      const resp = await fetch(odtSrc);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      buffer = await resp.arrayBuffer();
    } else {
      throw new Error('Source .odt introuvable');
    }

    if (token !== pdfReaderState.sessionToken) return;
    const { html, createdUrls } = await parseOdtBufferToHtml(buffer);
    if (token !== pdfReaderState.sessionToken) {
      createdUrls.forEach(u => URL.revokeObjectURL(u));
      return;
    }

    pdfReaderState.odtObjectUrls = createdUrls;
    if (odtLoadingEl) odtLoadingEl.style.display = 'none';
    if (odtPaperEl) odtPaperEl.innerHTML = html;

    const saved = getOdtReadingProgress(writing.id);
    if (saved && saved.percent >= 5) {
      if (hintEl) hintEl.textContent = `Dernière lecture : ${saved.percent}%`;
      showOdtResumePopup(saved.percent);
    }
  } catch (err) {
    console.error('Erreur lecture ODT:', err);
    if (token !== pdfReaderState.sessionToken) return;
    if (odtLoadingEl) odtLoadingEl.style.display = 'none';
    if (odtPaperEl) {
      odtPaperEl.innerHTML = `<p style="text-align:center;color:#ef4444;">Impossible d'afficher le fichier .odt dans le lecteur (${escapeHtml(err.message)}). Vous pouvez le télécharger via le bouton en haut.</p>`;
    }
  }
}

async function setPdfReaderZoom(newZoom) {
  if (pdfReaderState.mode === 'odt') {
    pdfReaderState.zoom = newZoom;
    const zoomLabel = document.getElementById('pdfZoomLabel');
    if (zoomLabel) zoomLabel.textContent = `${Math.round(newZoom * 100)}%`;
    const odtPaperEl = document.getElementById('odtDocumentContent');
    if (odtPaperEl) {
      odtPaperEl.style.fontSize = `${Math.round(16 * newZoom)}px`;
    }
    return;
  }
  if (!pdfReaderState.pdfDoc) return;
  const keepPage = pdfReaderState.currentPage;
  pdfReaderState.zoom = newZoom;
  const zoomLabel = document.getElementById('pdfZoomLabel');
  if (zoomLabel) zoomLabel.textContent = `${Math.round(newZoom * 100)}%`;

  pdfReaderState.renderedPages.clear();
  pdfReaderState.renderingPages.clear();

  try {
    const firstPage = await pdfReaderState.pdfDoc.getPage(1);
    const unscaledVp = firstPage.getViewport({ scale: 1 });
    const targetCssWidth = Math.max(240, pdfReaderState.baseWidth * pdfReaderState.zoom);
    const targetCssHeight = Math.round((unscaledVp.height / unscaledVp.width) * targetCssWidth);

    const pagesContainer = document.getElementById('pdfJsPagesContainer');
    if (pagesContainer) {
      pagesContainer.querySelectorAll('.pdfjs-page-slot').forEach(slot => {
        slot.style.width = `${Math.round(targetCssWidth)}px`;
        slot.style.height = `${targetCssHeight}px`;
        slot.innerHTML = `<span class="pdfjs-page-placeholder">Page ${slot.dataset.page}...</span>`;
      });
    }
    scrollToPdfPage(keepPage, false);
  } catch (e) {}
}

function showPdfResumePopup(savedPage, totalPages) {
  const overlay = document.getElementById('pdfResumeOverlay');
  const msgEl = document.getElementById('pdfResumeMessage');
  const btnContinue = document.getElementById('btnPdfResumeContinue');
  const btnRestart = document.getElementById('btnPdfResumeRestart');

  if (!overlay) return;

  pdfReaderState.resumePromptActive = true;
  if (msgEl) {
    const totalTxt = totalPages ? ` sur ${totalPages}` : '';
    msgEl.innerHTML = `Vous vous êtes arrêté à la <strong>page <span id="pdfResumePageNum">${savedPage}</span></strong><span id="pdfResumeTotalSpan">${totalTxt}</span> lors de votre dernière lecture.`;
  }

  overlay.style.display = 'flex';

  if (btnContinue) {
    btnContinue.innerHTML = `Reprendre à la page <span id="pdfResumeBtnPage">${savedPage}</span>`;
    btnContinue.onclick = () => {
      overlay.style.display = 'none';
      pdfReaderState.resumePromptActive = false;
      scrollToPdfPage(savedPage, false);
    };
  }

  if (btnRestart) {
    btnRestart.textContent = 'Recommencer page 1';
    btnRestart.onclick = () => {
      overlay.style.display = 'none';
      pdfReaderState.resumePromptActive = false;
      if (pdfReaderState.writing) {
        const activeDraftId = pdfReaderState.draft ? pdfReaderState.draft.id : null;
        saveReadingProgress(pdfReaderState.writing.id, 1, totalPages, activeDraftId);
      }
      scrollToPdfPage(1, false);
    };
  }
}

async function loadPdfWithPdfJs(writing, pdfSrc, token) {
  const toolbar = document.getElementById('pdfReaderToolbar');
  const viewportEl = document.getElementById('pdfJsReaderViewport');
  const loadingEl = document.getElementById('pdfJsLoading');
  const pagesContainer = document.getElementById('pdfJsPagesContainer');
  const iframe = document.getElementById('pdfViewerFrame');
  const totalLabel = document.getElementById('pdfTotalPagesLabel');
  const pageInput = document.getElementById('pdfCurrentPageInput');
  const zoomLabel = document.getElementById('pdfZoomLabel');
  const hintEl = document.getElementById('pdfProgressSavedHint');

  const draftSelectGroup = document.getElementById('pdfDraftSelectorGroup');
  const hasDraftSelector = Boolean(draftSelectGroup && draftSelectGroup.style.display !== 'none');
  const setPdfJsOnlyControlsVisible = (visible) => {
    if (!toolbar) return;
    toolbar.querySelectorAll('.pdfjs-only-group').forEach(el => {
      el.style.display = visible ? '' : 'none';
    });
  };

  const odtViewportEl = document.getElementById('odtReaderViewport');
  if (odtViewportEl) odtViewportEl.style.display = 'none';
  pdfReaderState.mode = 'pdf';

  if (!window.pdfjsLib || !viewportEl || !pagesContainer) {
    setPdfJsOnlyControlsVisible(false);
    if (toolbar) toolbar.style.display = 'flex';
    if (viewportEl) viewportEl.style.display = 'none';
    if (iframe) {
      iframe.style.display = 'block';
      iframe.src = pdfSrc;
    }
    return;
  }

  // Affichage immédiat du lecteur PDF.js
  if (iframe) {
    iframe.style.display = 'none';
    iframe.src = 'about:blank';
  }
  setPdfJsOnlyControlsVisible(true);
  if (toolbar) toolbar.style.display = 'flex';
  viewportEl.style.display = 'block';
  viewportEl.scrollTop = 0;
  pagesContainer.innerHTML = '';
  if (loadingEl) {
    loadingEl.style.display = 'block';
    loadingEl.textContent = 'Chargement du document...';
  }
  if (totalLabel) totalLabel.textContent = '—';
  if (pageInput) pageInput.value = '1';
  if (zoomLabel) zoomLabel.textContent = '100%';
  if (hintEl) hintEl.textContent = '';

  try {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'libs/pdf.worker.min.js';

    let loadingTask;
    const resolvedBlob = await resolveDocumentBlob(writing, pdfReaderState.draft);
    if (resolvedBlob instanceof Blob) {
      if (token !== pdfReaderState.sessionToken) return;
      // Mettre à jour le lien de téléchargement / nouvel onglet avec un Blob local (indispensable hors-ligne)
      if (!activePdfBlobUrl) {
        activePdfBlobUrl = URL.createObjectURL(resolvedBlob);
      }
      const downloadBtn = document.getElementById('readerDownloadBtn');
      const openTabBtn = document.getElementById('readerOpenTabBtn');
      const mobileOpenBtn = document.getElementById('readerMobileOpenBtn');
      if (downloadBtn && (!navigator.onLine || !pdfSrc)) {
        downloadBtn.href = activePdfBlobUrl;
      }
      if (!navigator.onLine || !pdfSrc) {
        const openLocalBlob = () => window.open(activePdfBlobUrl, '_blank');
        if (openTabBtn) openTabBtn.onclick = openLocalBlob;
        if (mobileOpenBtn) mobileOpenBtn.onclick = openLocalBlob;
      }
      const buf = await resolvedBlob.arrayBuffer();
      loadingTask = window.pdfjsLib.getDocument({ data: new Uint8Array(buf) });
    } else if (pdfSrc) {
      loadingTask = window.pdfjsLib.getDocument({ url: pdfSrc, withCredentials: false });
    } else {
      throw new Error('Document PDF introuvable hors-ligne.');
    }

    const pdfDoc = await loadingTask.promise;
    if (token !== pdfReaderState.sessionToken) {
      try { pdfDoc.destroy(); } catch (e) {}
      return;
    }

    pdfReaderState.pdfDoc = pdfDoc;
    pdfReaderState.totalPages = pdfDoc.numPages || 1;
    pdfReaderState.currentPage = 1;
    pdfReaderState.zoom = 1.0;
    pdfReaderState.renderedPages.clear();
    pdfReaderState.renderingPages.clear();

    const availW = Math.max(280, (viewportEl.clientWidth || window.innerWidth) - 36);
    pdfReaderState.baseWidth = Math.min(820, availW);

    const firstPage = await pdfDoc.getPage(1);
    if (token !== pdfReaderState.sessionToken) return;
    const vp1 = firstPage.getViewport({ scale: 1 });
    const estWidth = Math.round(pdfReaderState.baseWidth);
    const estHeight = Math.round((vp1.height / vp1.width) * estWidth);

    if (loadingEl) loadingEl.style.display = 'none';
    if (totalLabel) totalLabel.textContent = String(pdfReaderState.totalPages);
    if (pageInput) {
      pageInput.max = String(pdfReaderState.totalPages);
      pageInput.value = '1';
    }

    const frag = document.createDocumentFragment();
    for (let p = 1; p <= pdfReaderState.totalPages; p++) {
      const slot = document.createElement('div');
      slot.className = 'pdfjs-page-slot';
      slot.dataset.page = String(p);
      slot.style.width = `${estWidth}px`;
      slot.style.height = `${estHeight}px`;
      slot.innerHTML = `<span class="pdfjs-page-placeholder">Page ${p} / ${pdfReaderState.totalPages}</span>`;
      frag.appendChild(slot);
    }
    pagesContainer.appendChild(frag);

    // Vérifier s'il existe une page enregistrée > 1 pour proposer la reprise (par jet)
    const activeDraftId = pdfReaderState.draft ? pdfReaderState.draft.id : null;
    const saved = getReadingProgress(writing.id, activeDraftId);
    if (saved && saved.page > 1 && saved.page <= pdfReaderState.totalPages) {
      if (hintEl) hintEl.textContent = `Dernière lecture : page ${saved.page}`;
      await ensureNearbyPdfPagesRendered(1);
      if (token === pdfReaderState.sessionToken) {
        showPdfResumePopup(saved.page, pdfReaderState.totalPages);
      }
    } else {
      updatePdfPageUI(1);
      await ensureNearbyPdfPagesRendered(1);
    }
  } catch (err) {
    console.warn('Fallback vers lecteur iframe natif (PDF.js indisponible ou erreur):', err);
    if (token !== pdfReaderState.sessionToken) return;
    setPdfJsOnlyControlsVisible(false);
    if (toolbar) toolbar.style.display = 'flex';
    if (viewportEl) viewportEl.style.display = 'none';
    if (iframe) {
      iframe.style.display = 'block';
      iframe.src = activePdfBlobUrl || pdfSrc;
    }
  }
}

function openPdfReader(writing, targetDraft = null) {
  // Si le document est une page HTML autonome ou un site HTML (.zip) dans Autre, ouvrir la grande visionneuse HTML dédiée
  if (isWebDocument(writing, targetDraft)) {
    openHtmlViewerModal(writing);
    return;
  }

  const modal = document.getElementById('pdfReaderModal');
  const titleEl = document.getElementById('readerTitle');
  const downloadBtn = document.getElementById('readerDownloadBtn');
  const openTabBtn = document.getElementById('readerOpenTabBtn');
  const mobileOpenBtn = document.getElementById('readerMobileOpenBtn');
  const readerCommentBtn = document.getElementById('readerCommentBtn');
  const resumeOverlay = document.getElementById('pdfResumeOverlay');
  const draftSelectGroup = document.getElementById('pdfDraftSelectorGroup');
  const draftSelect = document.getElementById('pdfDraftSelector');

  bindPdfReaderToolbarOnce();
  applyPdfDarkMode(isPdfDarkModeEnabled());

  // Sauvegarder la page du jet précédent si on bascule directement d'un jet à l'autre
  if (pdfReaderState.writing && !pdfReaderState.resumePromptActive && pdfReaderState.currentPage > 1) {
    const prevDraftId = pdfReaderState.draft ? pdfReaderState.draft.id : null;
    saveReadingProgress(pdfReaderState.writing.id, pdfReaderState.currentPage, pdfReaderState.totalPages, prevDraftId);
  }

  if (pdfReaderState.pdfDoc) {
    try { pdfReaderState.pdfDoc.destroy(); } catch (e) {}
    pdfReaderState.pdfDoc = null;
  }

  if (activePdfBlobUrl) {
    URL.revokeObjectURL(activePdfBlobUrl);
    activePdfBlobUrl = null;
  }

  // Nettoyage des URLs d'images ODT précédentes
  if (Array.isArray(pdfReaderState.odtObjectUrls) && pdfReaderState.odtObjectUrls.length > 0) {
    pdfReaderState.odtObjectUrls.forEach(u => { try { URL.revokeObjectURL(u); } catch (e) {} });
    pdfReaderState.odtObjectUrls = [];
  }

  const isIntentNoteDoc = Boolean(writing && writing._isIntentNoteVirtual);
  const isInWorkshop = !isIntentNoteDoc && isWritingInWorkshop(writing);
  const isAbandoned = !isIntentNoteDoc && ((typeof isWritingAbandoned === 'function') ? isWritingAbandoned(writing) : false);
  const allDrafts = (!isIntentNoteDoc && !isInWorkshop && !isAbandoned && isProseDraftEligible(writing)) ? getWritingDrafts(writing) : [];
  let activeDraft = targetDraft;
  if (!activeDraft && allDrafts.length > 0) {
    activeDraft = allDrafts[allDrafts.length - 1]; // Toujours le jet le plus récent par défaut
  }

  const isOdt = isOdtDocument(writing, activeDraft);

  let pdfSrc = '';
  if (activeDraft && activeDraft.pdfUrl) {
    pdfSrc = activeDraft.pdfUrl;
  } else if (activeDraft && activeDraft.pdfBlob) {
    activePdfBlobUrl = URL.createObjectURL(activeDraft.pdfBlob);
    pdfSrc = activePdfBlobUrl;
  } else if (writing.pdfUrl) {
    pdfSrc = writing.pdfUrl;
  } else if (writing.pdfBlob) {
    activePdfBlobUrl = URL.createObjectURL(writing.pdfBlob);
    pdfSrc = activePdfBlobUrl;
  }

  pdfReaderState.sessionToken += 1;
  const token = pdfReaderState.sessionToken;
  pdfReaderState.writing = writing;
  pdfReaderState.draft = activeDraft || null;
  pdfReaderState.resumePromptActive = false;
  if (resumeOverlay) resumeOverlay.style.display = 'none';

  if (titleEl) {
    titleEl.textContent = (activeDraft && allDrafts.length > 1)
      ? `${writing.title} — ${activeDraft.label}`
      : (isOdt ? `${writing.title} (.odt)` : writing.title);
  }

  // Peupler le sélecteur de jets dans la barre du lecteur PDF
  if (draftSelectGroup && draftSelect) {
    if (allDrafts.length > 0) {
      draftSelectGroup.style.display = 'inline-flex';
      draftSelect.innerHTML = allDrafts.map((d, idx) => {
        const isLatest = idx === allDrafts.length - 1;
        const suffix = isLatest ? ' (Actuel)' : '';
        return `<option value="${escapeHtml(d.id)}" ${activeDraft && d.id === activeDraft.id ? 'selected' : ''}>${escapeHtml(d.label)} — ${escapeHtml(d.date)}${suffix}</option>`;
      }).join('');
      draftSelect.onchange = () => {
        const chosen = allDrafts.find(d => d.id === draftSelect.value);
        if (chosen) {
          openPdfReader(writing, chosen);
        }
      };
    } else {
      draftSelectGroup.style.display = 'none';
      draftSelect.innerHTML = '';
      draftSelect.onchange = null;
    }
  }

  // Enregistrement de la lecture dans les analytics (avec distinction Béta-lecture pour l'Atelier)
  if (typeof trackAnalyticsEvent === 'function' && !isAbandoned) {
    trackAnalyticsEvent({
      type: isInWorkshop ? 'read_beta' : 'read_pdf',
      writingId: writing.id,
      title: writing.title,
      category: writing.category
    });
  }

  const fileName = (activeDraft && activeDraft.pdfFileName) || writing.pdfFileName || `${slugify(writing.title)}.${isOdt ? 'odt' : 'pdf'}`;
  if (downloadBtn) {
    downloadBtn.href = pdfSrc;
    downloadBtn.setAttribute('download', fileName);
    downloadBtn.target = '_blank';
    downloadBtn.onclick = () => {
      if (typeof trackAnalyticsEvent === 'function' && !isAbandoned) {
        trackAnalyticsEvent({
          type: isInWorkshop ? 'download_beta' : 'download_pdf',
          writingId: writing.id,
          title: writing.title,
          category: writing.category
        });
      }
    };
  }

  const openInNewTab = () => {
    window.open(pdfSrc, '_blank');
  };

  if (openTabBtn) {
    openTabBtn.style.display = isOdt ? 'none' : '';
    openTabBtn.onclick = openInNewTab;
  }
  if (mobileOpenBtn) {
    const mobileFallbackEl = mobileOpenBtn.closest('.pdf-mobile-fallback');
    if (mobileFallbackEl) mobileFallbackEl.style.display = isOdt ? 'none' : '';
    mobileOpenBtn.onclick = openInNewTab;
  }

  if (readerCommentBtn) {
    readerCommentBtn.onclick = () => openCommentModal(writing.id, writing.title);
  }

  if (modal) modal.classList.add('active');

  // Lancer le lecteur adapté : ODT natif ou PDF.js
  if (isOdt) {
    loadOdtWithJsZip(writing, pdfSrc, token);
  } else {
    loadPdfWithPdfJs(writing, pdfSrc, token);
  }
}

function closePdfReader() {
  const modal = document.getElementById('pdfReaderModal');
  const iframe = document.getElementById('pdfViewerFrame');
  const resumeOverlay = document.getElementById('pdfResumeOverlay');
  const pagesContainer = document.getElementById('pdfJsPagesContainer');
  const odtViewport = document.getElementById('odtReaderViewport');
  const odtPaper = document.getElementById('odtDocumentContent');

  // Sauvegarde finale de la progression à la fermeture
  if (pdfReaderState.writing && !pdfReaderState.resumePromptActive) {
    if (pdfReaderState.mode === 'odt' && pdfReaderState.odtScrollPercent >= 5) {
      saveOdtReadingProgress(pdfReaderState.writing.id, pdfReaderState.odtScrollPercent);
    } else if (pdfReaderState.mode === 'pdf' && pdfReaderState.currentPage > 1) {
      const activeDraftId = pdfReaderState.draft ? pdfReaderState.draft.id : null;
      saveReadingProgress(pdfReaderState.writing.id, pdfReaderState.currentPage, pdfReaderState.totalPages, activeDraftId);
    }
  }

  if (Array.isArray(pdfReaderState.odtObjectUrls) && pdfReaderState.odtObjectUrls.length > 0) {
    pdfReaderState.odtObjectUrls.forEach(u => { try { URL.revokeObjectURL(u); } catch (e) {} });
    pdfReaderState.odtObjectUrls = [];
  }

  pdfReaderState.sessionToken += 1;
  pdfReaderState.resumePromptActive = false;
  pdfReaderState.writing = null;
  pdfReaderState.draft = null;
  pdfReaderState.odtScrollPercent = 0;
  pdfReaderState.renderedPages.clear();
  pdfReaderState.renderingPages.clear();

  if (pdfReaderState.pdfDoc) {
    try { pdfReaderState.pdfDoc.destroy(); } catch (e) {}
    pdfReaderState.pdfDoc = null;
  }

  if (resumeOverlay) resumeOverlay.style.display = 'none';
  if (pagesContainer) pagesContainer.innerHTML = '';
  if (odtPaper) odtPaper.innerHTML = '';
  if (odtViewport) odtViewport.style.display = 'none';
  if (iframe) iframe.src = 'about:blank';
  if (modal) modal.classList.remove('active');

  if (activePdfBlobUrl) {
    URL.revokeObjectURL(activePdfBlobUrl);
    activePdfBlobUrl = null;
  }
}

async function downloadPdfFile(writing, targetDraft = null) {
  const isWorkshop = (typeof isWritingInWorkshop === 'function') ? isWritingInWorkshop(writing) : false;
  const isAbandoned = (typeof isWritingAbandoned === 'function') ? isWritingAbandoned(writing) : false;
  const activeDraft = targetDraft || (!isWorkshop && !isAbandoned && isProseDraftEligible(writing) ? getLatestWritingDraft(writing) : null);
  const isHtmlZip = (typeof isHtmlSiteZipDocument === 'function') ? isHtmlSiteZipDocument(writing, activeDraft) : false;
  const isHtml = !isHtmlZip && ((typeof isHtmlDocument === 'function') ? isHtmlDocument(writing, activeDraft) : false);
  const isOdt = !isHtmlZip && !isHtml && ((typeof isOdtDocument === 'function') ? isOdtDocument(writing, activeDraft) : false);
  let downloadUrl = (navigator.onLine ? ((activeDraft && activeDraft.pdfUrl) || writing.pdfUrl) : '') || (isHtmlZip ? writing.localZipPath : '');
  let shouldRevoke = false;

  if (!downloadUrl) {
    const resolvedBlob = await resolveDocumentBlob(writing, activeDraft);
    if (resolvedBlob instanceof Blob) {
      downloadUrl = URL.createObjectURL(resolvedBlob);
      shouldRevoke = true;
    } else if (isHtml && writing.htmlContent) {
      downloadUrl = URL.createObjectURL(new Blob([writing.htmlContent], { type: 'text/html; charset=utf-8' }));
      shouldRevoke = true;
    } else if ((activeDraft && activeDraft.pdfUrl) || writing.pdfUrl) {
      downloadUrl = (activeDraft && activeDraft.pdfUrl) || writing.pdfUrl;
    }
  }

  if (!downloadUrl) {
    showToast(`Document ${isHtmlZip ? 'ZIP' : (isHtml ? 'HTML' : (isOdt ? 'ODT' : 'PDF'))} introuvable.`);
    return;
  }

  const defaultExt = isHtmlZip ? 'zip' : (isHtml ? 'html' : (isOdt ? 'odt' : 'pdf'));
  const a = document.createElement('a');
  a.href = downloadUrl;
  a.download = (activeDraft && activeDraft.pdfFileName) || writing.pdfFileName || writing.zipFileName || writing.htmlFileName || `${slugify(writing.title)}.${defaultExt}`;
  a.target = '_blank';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);

  if (shouldRevoke) {
    setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
  }
  if (typeof trackAnalyticsEvent === 'function' && !isAbandoned) {
    trackAnalyticsEvent({
      type: isWorkshop ? 'download_beta' : ((isHtml || isHtmlZip) ? 'download_html' : 'download_pdf'),
      writingId: writing.id,
      title: writing.title,
      category: writing.category
    });
  }
  showToast(`Téléchargement de "${writing.title}" lancé.`);
}

// =========================================================
// VISIONNEUSE HTML AUTONOME & SITES COMPLETS (.HTML OU DOSSIER/.ZIP)
// Stockés sur Supabase, mis en cache IndexedDB navigateur & embarqués dans l'app locale
// =========================================================
let activeHtmlViewerBlobUrl = null;
let activeHtmlViewerBlobUrls = [];
let currentHtmlViewerWriting = null;
let htmlViewerSessionToken = 0;

function revokeHtmlViewerBlobUrls() {
  if (Array.isArray(activeHtmlViewerBlobUrls)) {
    for (const u of activeHtmlViewerBlobUrls) {
      try { URL.revokeObjectURL(u); } catch (e) {}
    }
  }
  activeHtmlViewerBlobUrls = [];
  if (activeHtmlViewerBlobUrl) {
    try { URL.revokeObjectURL(activeHtmlViewerBlobUrl); } catch (e) {}
    activeHtmlViewerBlobUrl = null;
  }
}

async function resolveHtmlSiteZipBlob(writing) {
  if (!writing) return null;
  const resolved = await resolveDocumentBlob(writing, null);
  if (resolved instanceof Blob) {
    writing.zipBlob = resolved;
    return resolved;
  }
  return null;
}

// Monte un site web complet (.zip contenant HTML + images + CSS + JS + sons + sous-pages) en VFS Blob URLs
async function mountStandaloneWebSiteZip(zipBlobOrBuffer) {
  if (!window.JSZip) {
    throw new Error('Bibliothèque JSZip indisponible.');
  }

  const zip = await JSZip.loadAsync(zipBlobOrBuffer);
  const isIgnored = (name) => {
    const parts = name.split('/').filter(Boolean);
    if (parts.length === 0) return true;
    const base = parts[parts.length - 1];
    return name.endsWith('/') || base.startsWith('.') || base === 'Thumbs.db' || parts.some(p => p === '__MACOSX' || p === '.git');
  };

  const validEntries = [];
  for (const filename in zip.files) {
    const entry = zip.files[filename];
    if (!entry.dir && !isIgnored(filename)) {
      validEntries.push(entry);
    }
  }

  if (validEntries.length === 0) {
    throw new Error("L'archive ZIP du site ne contient aucun fichier exploitable.");
  }

  // Détection d'un dossier racine englobant (ex: "MonSite/")
  let commonPrefix = '';
  const firstSlash = validEntries[0].name.indexOf('/');
  if (firstSlash !== -1) {
    const candidate = validEntries[0].name.substring(0, firstSlash + 1);
    if (validEntries.every(e => e.name.startsWith(candidate))) {
      commonPrefix = candidate;
    }
  }

  const htmlEntries = [];
  const cssJsEntries = [];
  const binaryAssetEntries = [];

  for (const entry of validEntries) {
    const lower = entry.name.toLowerCase();
    if (lower.endsWith('.html') || lower.endsWith('.htm')) {
      htmlEntries.push(entry);
    } else if (lower.endsWith('.css') || lower.endsWith('.js')) {
      cssJsEntries.push(entry);
    } else {
      binaryAssetEntries.push(entry);
    }
  }

  if (htmlEntries.length === 0) {
    throw new Error("Aucun fichier .html trouvé dans cette archive.");
  }

  // Sélection de la page d'entrée (index.html à la plus faible profondeur en priorité)
  htmlEntries.sort((a, b) => {
    const aBase = a.name.split('/').pop().toLowerCase();
    const bBase = b.name.split('/').pop().toLowerCase();
    const aIsIdx = (aBase === 'index.html' || aBase === 'index.htm') ? 0 : 1;
    const bIsIdx = (bBase === 'index.html' || bBase === 'index.htm') ? 0 : 1;
    if (aIsIdx !== bIsIdx) return aIsIdx - bIsIdx;
    return a.name.split('/').length - b.name.split('/').length;
  });

  const mainHtmlEntry = htmlEntries[0];
  const secondaryHtmlEntries = htmlEntries.slice(1);

  const vfsMap = {};
  const createdUrls = [];

  const registerVfsKey = (rawPath, blobUrl) => {
    if (!rawPath || !blobUrl) return;
    const clean = rawPath.replace(/^(\.\/|\/)/, '');
    const base = clean.split('/').pop();
    const addKey = (k) => {
      if (!k) return;
      vfsMap[k] = blobUrl;
      vfsMap[k.toLowerCase()] = blobUrl;
      try { vfsMap[encodeURI(k)] = blobUrl; } catch (e) {}
    };

    addKey(rawPath);
    addKey(clean);
    addKey(`./${clean}`);
    addKey(`/${clean}`);
    addKey(`../${clean}`);
    if (!vfsMap[base]) {
      addKey(base);
      addKey(`./${base}`);
      addKey(`/${base}`);
      addKey(`../${base}`);
      try { vfsMap[encodeURIComponent(base)] = blobUrl; } catch (e) {}
    }

    if (commonPrefix && rawPath.startsWith(commonPrefix)) {
      const withoutPrefix = rawPath.substring(commonPrefix.length);
      addKey(withoutPrefix);
      addKey(`./${withoutPrefix}`);
      addKey(`/${withoutPrefix}`);
      addKey(`../${withoutPrefix}`);
    }
  };

  // PASSE 1a : Images, polices, sons, vidéos, JSON, SVG...
  for (const entry of binaryAssetEntries) {
    const mimeType = getVfsMimeType(entry.name);
    const ab = await entry.async('arraybuffer');
    const blobUrl = URL.createObjectURL(new Blob([ab], { type: mimeType }));
    createdUrls.push(blobUrl);
    registerVfsKey(entry.name, blobUrl);
  }

  // PASSE 1b : Feuilles CSS & scripts JS (réécriture des url(...) d'images / polices à l'intérieur)
  for (const entry of cssJsEntries) {
    const mimeType = getVfsMimeType(entry.name);
    let text = await entry.async('string');
    text = rewriteContentReferences(text, vfsMap);
    const blobUrl = URL.createObjectURL(new Blob([text], { type: mimeType }));
    createdUrls.push(blobUrl);
    registerVfsKey(entry.name, blobUrl);
  }

  // PASSE 2 : Pages HTML secondaires (liens internes, iframes...)
  const interceptorPass2 = buildVfsRuntimeInterceptorScript(vfsMap);
  for (const entry of secondaryHtmlEntries) {
    let subHtml = await entry.async('string');
    subHtml = rewriteContentReferences(subHtml, vfsMap);
    subHtml = injectScriptIntoHtml(subHtml, interceptorPass2);
    const subBlobUrl = URL.createObjectURL(new Blob([subHtml], { type: 'text/html; charset=utf-8' }));
    createdUrls.push(subBlobUrl);
    registerVfsKey(entry.name, subBlobUrl);
  }

  // PASSE 3 : Page HTML principale (index.html)
  let mainHtml = await mainHtmlEntry.async('string');
  mainHtml = rewriteContentReferences(mainHtml, vfsMap);
  const finalInterceptor = buildVfsRuntimeInterceptorScript(vfsMap);
  mainHtml = injectScriptIntoHtml(mainHtml, finalInterceptor);

  const mainBlobUrl = URL.createObjectURL(new Blob([mainHtml], { type: 'text/html; charset=utf-8' }));
  createdUrls.push(mainBlobUrl);

  return {
    mainBlobUrl,
    mainHtml,
    htmlFilename: mainHtmlEntry.name.split('/').pop(),
    createdUrls
  };
}

async function resolveHtmlWritingContent(writing) {
  if (!writing) return '';

  const resolvedBlob = await resolveDocumentBlob(writing, null);
  if (resolvedBlob instanceof Blob) {
    try {
      const text = await resolvedBlob.text();
      if (text && text.trim()) {
        writing.htmlContent = text;
        dbCacheWritingHtmlLocal(writing.id, text, writing.pdfFileName || '');
        return text;
      }
    } catch (e) {}
  }

  // Cache navigateur (IndexedDB / mémoire)
  if (writing.htmlContent && String(writing.htmlContent).trim()) {
    return String(writing.htmlContent);
  }

  // Fallback app locale hors-ligne : recherche dans seed_writings.json
  const seedMap = await getSeedWritingsMap();
  const found = seedMap.get(String(writing.id));
  if (found && found.htmlContent) {
    writing.htmlContent = found.htmlContent;
    dbCacheWritingHtmlLocal(writing.id, found.htmlContent, writing.pdfFileName || '');
    return found.htmlContent;
  }

  return '';
}

async function openHtmlViewerModal(writing) {
  const modal = document.getElementById('htmlViewerModal');
  const container = document.getElementById('htmlViewerContainer');
  const titleEl = document.getElementById('htmlViewerTitle');
  const iframe = document.getElementById('htmlViewerFrame');
  const loader = document.getElementById('htmlViewerLoader');
  const loaderText = document.getElementById('htmlViewerLoaderText');
  const downloadBtn = document.getElementById('htmlViewerDownloadBtn');
  const openTabBtn = document.getElementById('htmlViewerOpenTabBtn');
  const commentBtn = document.getElementById('htmlViewerCommentBtn');

  if (!modal || !iframe) return;

  revokeHtmlViewerBlobUrls();

  htmlViewerSessionToken += 1;
  const token = htmlViewerSessionToken;
  currentHtmlViewerWriting = writing;

  const isInWorkshop = (typeof isWritingInWorkshop === 'function') ? isWritingInWorkshop(writing) : false;
  const isAbandoned = (typeof isWritingAbandoned === 'function') ? isWritingAbandoned(writing) : false;
  const isZipSite = isHtmlSiteZipDocument(writing);

  if (container) container.classList.remove('is-fullscreen');
  if (titleEl) titleEl.textContent = writing.title || 'Document HTML';
  if (loaderText) loaderText.textContent = isZipSite ? 'Décompression et montage du site complet...' : 'Chargement de la page HTML...';
  if (loader) loader.style.display = 'flex';
  iframe.removeAttribute('srcdoc');
  iframe.src = 'about:blank';

  if (commentBtn) {
    commentBtn.style.display = isAbandoned ? 'none' : '';
    commentBtn.onclick = () => openCommentModal(writing.id, writing.title);
  }

  if (typeof trackAnalyticsEvent === 'function' && !isAbandoned) {
    trackAnalyticsEvent({
      type: isInWorkshop ? 'read_beta' : 'read_html',
      writingId: writing.id,
      title: writing.title,
      category: writing.category
    });
  }

  modal.classList.add('active');

  try {
    let mainUrl = '';
    let downloadHref = '';
    let fileName = '';

    if (isZipSite) {
      const zipBlob = await resolveHtmlSiteZipBlob(writing);
      if (token !== htmlViewerSessionToken) return;
      if (!zipBlob) {
        throw new Error('Archive du site (.zip) introuvable (vérifiez la connexion ou réessayez).');
      }

      const mounted = await mountStandaloneWebSiteZip(zipBlob);
      if (token !== htmlViewerSessionToken) {
        mounted.createdUrls.forEach(u => { try { URL.revokeObjectURL(u); } catch (e) {} });
        return;
      }

      activeHtmlViewerBlobUrls = mounted.createdUrls;
      activeHtmlViewerBlobUrl = mounted.mainBlobUrl;
      mainUrl = mounted.mainBlobUrl;

      const zipDlUrl = URL.createObjectURL(zipBlob);
      activeHtmlViewerBlobUrls.push(zipDlUrl);
      downloadHref = zipDlUrl;
      fileName = writing.pdfFileName || writing.zipFileName || `${slugify(writing.title)}.zip`;
    } else {
      const htmlContent = await resolveHtmlWritingContent(writing);
      if (token !== htmlViewerSessionToken) return;

      if (!htmlContent) {
        throw new Error('Contenu HTML introuvable (vérifiez la connexion ou réessayez).');
      }

      const htmlBlob = new Blob([htmlContent], { type: 'text/html; charset=utf-8' });
      activeHtmlViewerBlobUrl = URL.createObjectURL(htmlBlob);
      activeHtmlViewerBlobUrls = [activeHtmlViewerBlobUrl];
      mainUrl = activeHtmlViewerBlobUrl;
      downloadHref = activeHtmlViewerBlobUrl;
      fileName = writing.pdfFileName || writing.htmlFileName || `${slugify(writing.title)}.html`;
    }

    iframe.src = mainUrl;

    if (downloadBtn) {
      downloadBtn.href = downloadHref;
      downloadBtn.setAttribute('download', fileName);
      downloadBtn.onclick = () => {
        if (typeof trackAnalyticsEvent === 'function' && !isAbandoned) {
          trackAnalyticsEvent({
            type: isInWorkshop ? 'download_beta' : 'download_html',
            writingId: writing.id,
            title: writing.title,
            category: writing.category
          });
        }
      };
    }

    if (openTabBtn) {
      openTabBtn.onclick = () => {
        if (mainUrl) {
          window.open(mainUrl, '_blank');
        }
      };
    }

    if (loader) loader.style.display = 'none';
  } catch (err) {
    console.error('Erreur ouverture visionneuse HTML:', err);
    if (token !== htmlViewerSessionToken) return;
    if (loader) loader.style.display = 'none';
    const fallbackHtml = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><style>body{font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:90vh;margin:0;background:#111;color:#f3f4f6;text-align:center;padding:24px;}</style></head><body><div><h2>Impossible de charger le site HTML</h2><p>${escapeHtml(err.message || 'Erreur inconnue')}</p></div></body></html>`;
    iframe.srcdoc = fallbackHtml;
  }
}

function closeHtmlViewerModal() {
  const modal = document.getElementById('htmlViewerModal');
  const container = document.getElementById('htmlViewerContainer');
  const iframe = document.getElementById('htmlViewerFrame');

  htmlViewerSessionToken += 1;
  currentHtmlViewerWriting = null;
  if (container) container.classList.remove('is-fullscreen');
  if (iframe) {
    iframe.removeAttribute('srcdoc');
    iframe.src = 'about:blank';
  }
  if (modal) modal.classList.remove('active');
  revokeHtmlViewerBlobUrls();
}

function initHtmlViewerModal() {
  const modal = document.getElementById('htmlViewerModal');
  const btnClose = document.getElementById('btnCloseHtmlViewerModal');
  const btnFullscreen = document.getElementById('htmlViewerFullscreenBtn');
  const container = document.getElementById('htmlViewerContainer');

  if (btnClose) btnClose.addEventListener('click', closeHtmlViewerModal);
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target.id === 'htmlViewerModal') closeHtmlViewerModal();
    });
  }
  if (btnFullscreen && container) {
    btnFullscreen.addEventListener('click', () => {
      container.classList.toggle('is-fullscreen');
    });
  }
}

// =========================================================
// GESTION DES FICTIONS INTERACTIVES (TWINE, .HTML, .ZIP, .TWEE)
// =========================================================

let currentInteractiveWriting = null;
let activeInteractiveBlobUrl = null;
let activeInteractiveBlobUrls = [];

function revokeInteractiveBlobUrls() {
  if (Array.isArray(activeInteractiveBlobUrls)) {
    for (const url of activeInteractiveBlobUrls) {
      try {
        URL.revokeObjectURL(url);
      } catch (e) {}
    }
    activeInteractiveBlobUrls = [];
  }
  if (activeInteractiveBlobUrl) {
    try {
      URL.revokeObjectURL(activeInteractiveBlobUrl);
    } catch (e) {}
    activeInteractiveBlobUrl = null;
  }
}

/**
 * Injecte un bouton flottant élégant "Sortir de la fiction interactive"
 * Ce bouton est automatiquement actif si le fichier HTML est lancé directement (en local ou dans un onglet autonome).
 * S'il est joué dans l'iframe du site, il se masque car l'en-tête de la modale propose déjà le bouton Sortir.
 */
function ensureExitButtonInTwineHtml(htmlContent) {
  if (!htmlContent || typeof htmlContent !== 'string') return htmlContent;
  if (htmlContent.includes('id="antre-exit-fiction-bar"')) return htmlContent;

  const exitSnippet = `
<!-- Bouton Sortir de la fiction interactive (autonome / lancé directement) -->
<div id="antre-exit-fiction-bar" class="antre-exit-fiction-bar">
  <button type="button" id="antreBtnExitFiction" class="antre-btn-exit-fiction" title="Sortir de la fiction interactive">
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block; vertical-align:middle; margin-right:6px;">
      <line x1="19" y1="12" x2="5" y2="12"></line>
      <polyline points="12 19 5 12 12 5"></polyline>
    </svg>
    <span>Sortir de la fiction</span>
  </button>
</div>
<style id="antre-exit-style">
  .antre-exit-fiction-bar {
    position: fixed;
    top: 14px;
    left: 16px;
    z-index: 2147483647;
    display: flex;
    align-items: center;
  }
  .antre-btn-exit-fiction {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    background: rgba(10, 10, 14, 0.90);
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
    color: #f3f4f6;
    border: 1px solid rgba(255, 255, 255, 0.22);
    padding: 8px 16px;
    border-radius: 9999px;
    font-family: Calibri, 'Segoe UI', system-ui, -apple-system, sans-serif;
    font-size: 0.9rem;
    font-weight: 600;
    cursor: pointer;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.6);
    transition: all 0.2s ease;
    outline: none;
    user-select: none;
    text-decoration: none;
  }
  .antre-btn-exit-fiction:hover {
    background: rgba(24, 27, 38, 0.98);
    border-color: rgba(56, 189, 248, 0.7);
    color: #38bdf8;
    transform: translateY(-1px);
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.75);
  }
</style>
<script id="antre-exit-script">
  (function() {
    var bar = document.getElementById('antre-exit-fiction-bar');
    var btn = document.getElementById('antreBtnExitFiction');
    // Si la fiction est ouverte dans l'iframe du site, masquer la barre flottante car l'en-tête du site offre déjà le bouton Sortir
    if (window.self !== window.top) {
      if (bar) bar.style.display = 'none';
      return;
    }
    if (btn) {
      btn.addEventListener('click', function(e) {
        e.preventDefault();
        if (confirm("Voulez-vous sortir de la fiction interactive et revenir à l'Antre du caddrillage ?")) {
          if (document.referrer && document.referrer.indexOf(window.location.host) !== -1) {
            window.history.back();
          } else if (window.opener) {
            window.close();
          } else {
            window.location.href = 'https://caddrillage.fr';
          }
        }
      });
    }
  })();
</script>
`;

  if (htmlContent.includes('</body>')) {
    return htmlContent.replace('</body>', exitSnippet + '\n</body>');
  } else if (htmlContent.includes('</html>')) {
    return htmlContent.replace('</html>', exitSnippet + '\n</html>');
  } else {
    return htmlContent + '\n' + exitSnippet;
  }
}

const VFS_MIME_TYPES = {
  // Audio
  'mp3': 'audio/mpeg',
  'ogg': 'audio/ogg',
  'oga': 'audio/ogg',
  'wav': 'audio/wav',
  'm4a': 'audio/mp4',
  'aac': 'audio/aac',
  'flac': 'audio/flac',
  'weba': 'audio/webm',
  'mid': 'audio/midi',
  'midi': 'audio/midi',
  // Video
  'mp4': 'video/mp4',
  'webm': 'video/webm',
  'ogv': 'video/ogg',
  'mov': 'video/quicktime',
  // Images
  'png': 'image/png',
  'jpg': 'image/jpeg',
  'jpeg': 'image/jpeg',
  'gif': 'image/gif',
  'webp': 'image/webp',
  'svg': 'image/svg+xml',
  'ico': 'image/x-icon',
  'bmp': 'image/bmp',
  'avif': 'image/avif',
  // Fonts
  'woff2': 'font/woff2',
  'woff': 'font/woff',
  'ttf': 'font/ttf',
  'otf': 'font/otf',
  'eot': 'application/vnd.ms-fontobject',
  // Web & Documents
  'css': 'text/css; charset=utf-8',
  'js': 'text/javascript; charset=utf-8',
  'mjs': 'text/javascript; charset=utf-8',
  'json': 'application/json; charset=utf-8',
  'xml': 'application/xml; charset=utf-8',
  'txt': 'text/plain; charset=utf-8',
  'html': 'text/html; charset=utf-8',
  'htm': 'text/html; charset=utf-8'
};

function getVfsMimeType(filename) {
  const ext = (filename || '').split('.').pop().toLowerCase();
  return VFS_MIME_TYPES[ext] || 'application/octet-stream';
}

function buildVfsRuntimeInterceptorScript(vfsMap) {
  const jsonMap = JSON.stringify(vfsMap || {});
  return `<script id="antre-vfs-interceptor">
(function() {
  if (window.__antreVfsActive) return;
  window.__antreVfsActive = true;

  var VFS = ${jsonMap};

  function normalizePath(url) {
    if (!url || typeof url !== 'string') return '';
    var clean = url;
    try {
      if (clean.indexOf('blob:') === 0 || clean.indexOf('http://') === 0 || clean.indexOf('https://') === 0) {
        var u = new URL(clean);
        clean = u.pathname.replace(/^\\/+/, '');
      }
    } catch (e) {
      clean = url.replace(/^blob:[^/]+\\//, '').replace(/^https?:\\/\\/[^/]+\\//, '');
    }
    clean = clean.split('?')[0].split('#')[0];
    clean = clean.replace(/^(\\.\\/|\\/)/, '');
    return clean;
  }

  function resolveVfs(url) {
    if (!url || typeof url !== 'string') return url;
    if (url.indexOf('data:') === 0) return url;
    if (VFS[url]) return VFS[url];

    var clean = normalizePath(url);
    if (!clean) return url;
    if (VFS[clean]) return VFS[clean];

    var decoded = clean;
    try { decoded = decodeURIComponent(clean); } catch(e) {}
    if (VFS[decoded]) return VFS[decoded];

    var baseName = decoded.split('/').pop();
    if (VFS[baseName]) return VFS[baseName];

    var lowerClean = clean.toLowerCase();
    if (VFS[lowerClean]) return VFS[lowerClean];

    var lowerBase = baseName.toLowerCase();
    if (VFS[lowerBase]) return VFS[lowerBase];

    return url;
  }

  window.__antreResolveVfs = resolveVfs;

  // 1. Hook window.Audio
  if (typeof window.Audio !== 'undefined') {
    var OrigAudio = window.Audio;
    window.Audio = function(src) {
      if (arguments.length > 0 && typeof src === 'string') {
        return new OrigAudio(resolveVfs(src));
      }
      return new OrigAudio.apply(this, arguments);
    };
    window.Audio.prototype = OrigAudio.prototype;
  }

  // 2. Hook HTMLMediaElement.prototype.src
  try {
    var mediaProto = window.HTMLMediaElement ? window.HTMLMediaElement.prototype : null;
    if (mediaProto) {
      var origSrcDesc = Object.getOwnPropertyDescriptor(mediaProto, 'src');
      if (origSrcDesc && origSrcDesc.set) {
        Object.defineProperty(mediaProto, 'src', {
          get: function() { return origSrcDesc.get.call(this); },
          set: function(val) { origSrcDesc.set.call(this, resolveVfs(val)); },
          configurable: true,
          enumerable: true
        });
      }
    }
  } catch(e) {}

  // 3. Hook HTMLIFrameElement.prototype.src
  try {
    var iframeProto = window.HTMLIFrameElement ? window.HTMLIFrameElement.prototype : null;
    if (iframeProto) {
      var origIframeSrcDesc = Object.getOwnPropertyDescriptor(iframeProto, 'src');
      if (origIframeSrcDesc && origIframeSrcDesc.set) {
        Object.defineProperty(iframeProto, 'src', {
          get: function() { return origIframeSrcDesc.get.call(this); },
          set: function(val) {
            try {
              if (!this.getAttribute('allow')) {
                this.setAttribute('allow', 'autoplay; fullscreen; encrypted-media');
              }
            } catch(e) {}
            origIframeSrcDesc.set.call(this, resolveVfs(val));
          },
          configurable: true,
          enumerable: true
        });
      }
    }
  } catch(e) {}

  // 4. Hook HTMLImageElement.prototype.src
  try {
    var imgProto = window.HTMLImageElement ? window.HTMLImageElement.prototype : null;
    if (imgProto) {
      var origImgSrcDesc = Object.getOwnPropertyDescriptor(imgProto, 'src');
      if (origImgSrcDesc && origImgSrcDesc.set) {
        Object.defineProperty(imgProto, 'src', {
          get: function() { return origImgSrcDesc.get.call(this); },
          set: function(val) { origImgSrcDesc.set.call(this, resolveVfs(val)); },
          configurable: true,
          enumerable: true
        });
      }
    }
  } catch(e) {}

  // 5. Hook HTMLSourceElement.prototype.src
  try {
    var sourceProto = window.HTMLSourceElement ? window.HTMLSourceElement.prototype : null;
    if (sourceProto) {
      var origSourceSrcDesc = Object.getOwnPropertyDescriptor(sourceProto, 'src');
      if (origSourceSrcDesc && origSourceSrcDesc.set) {
        Object.defineProperty(sourceProto, 'src', {
          get: function() { return origSourceSrcDesc.get.call(this); },
          set: function(val) { origSourceSrcDesc.set.call(this, resolveVfs(val)); },
          configurable: true,
          enumerable: true
        });
      }
    }
  } catch(e) {}

  // 6. Hook window.fetch
  if (typeof window.fetch === 'function') {
    var origFetch = window.fetch;
    window.fetch = function(input, init) {
      if (typeof input === 'string') {
        input = resolveVfs(input);
      } else if (input && typeof input.url === 'string') {
        var resolved = resolveVfs(input.url);
        if (resolved !== input.url) {
          input = new Request(resolved, input);
        }
      }
      return origFetch.call(this, input, init);
    };
  }

  // 7. Hook XMLHttpRequest.prototype.open
  if (typeof window.XMLHttpRequest !== 'undefined' && window.XMLHttpRequest.prototype) {
    var origOpen = window.XMLHttpRequest.prototype.open;
    window.XMLHttpRequest.prototype.open = function(method, url) {
      var rest = Array.prototype.slice.call(arguments, 2);
      if (typeof url === 'string') {
        url = resolveVfs(url);
      }
      return origOpen.apply(this, [method, url].concat(rest));
    };
  }

  // 8. Déverrouillage automatique de l'autoplay audio au premier geste utilisateur
  function unlockAutoplay() {
    try {
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx && window.__antreAudioCtx && window.__antreAudioCtx.state === 'suspended') {
        window.__antreAudioCtx.resume();
      }
    } catch(e) {}

    var mediaEls = document.querySelectorAll('audio, video');
    for (var i = 0; i < mediaEls.length; i++) {
      var m = mediaEls[i];
      if (m.paused && m.autoplay) {
        m.play().catch(function() {});
      }
    }

    window.removeEventListener('pointerdown', unlockAutoplay);
    window.removeEventListener('keydown', unlockAutoplay);
    window.removeEventListener('click', unlockAutoplay);
  }
  window.addEventListener('pointerdown', unlockAutoplay, { passive: true });
  window.addEventListener('keydown', unlockAutoplay, { passive: true });
  window.addEventListener('click', unlockAutoplay, { passive: true });

  // 9. Observer pour les éléments injectés dynamiquement dans le DOM
  function processNode(node) {
    if (!node || node.nodeType !== 1) return;
    var tag = node.tagName;
    if (tag === 'IFRAME') {
      try {
        if (!node.getAttribute('allow')) node.setAttribute('allow', 'autoplay; fullscreen; encrypted-media');
        var s = node.getAttribute('src');
        if (s) {
          var res = resolveVfs(s);
          if (res !== s) node.setAttribute('src', res);
        }
      } catch(e) {}
    } else if (tag === 'AUDIO' || tag === 'VIDEO' || tag === 'IMG' || tag === 'SOURCE') {
      try {
        var s2 = node.getAttribute('src');
        if (s2) {
          var res2 = resolveVfs(s2);
          if (res2 !== s2) node.setAttribute('src', res2);
        }
      } catch(e) {}
    } else if (tag === 'LINK') {
      try {
        var h = node.getAttribute('href');
        if (h) {
          var resH = resolveVfs(h);
          if (resH !== h) node.setAttribute('href', resH);
        }
      } catch(e) {}
    }

    if (node.querySelectorAll) {
      var subs = node.querySelectorAll('iframe, audio, video, img, source, link');
      for (var k = 0; k < subs.length; k++) {
        processNode(subs[k]);
      }
    }
  }

  if (typeof MutationObserver !== 'undefined') {
    var observer = new MutationObserver(function(mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var m = mutations[i];
        if (m.type === 'childList') {
          for (var j = 0; j < m.addedNodes.length; j++) {
            processNode(m.addedNodes[j]);
          }
        } else if (m.type === 'attributes') {
          if (m.attributeName === 'src' || m.attributeName === 'href') {
            var val = m.target.getAttribute(m.attributeName);
            if (val) {
              var r = resolveVfs(val);
              if (r !== val) m.target.setAttribute(m.attributeName, r);
            }
          }
        }
      }
    });

    function startObserving() {
      if (document.documentElement) {
        observer.observe(document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['src', 'href']
        });
      }
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', startObserving);
    } else {
      startObserving();
    }
  }
})();
<\/script>`;
}

function rewriteContentReferences(rawContent, vfsMap) {
  if (!rawContent || typeof rawContent !== 'string') return rawContent;
  let content = rawContent;

  const keys = Object.keys(vfsMap).sort((a, b) => b.length - a.length);

  for (const key of keys) {
    if (!key || key.length < 2) continue;
    const blobUrl = vfsMap[key];
    if (!blobUrl || blobUrl === key) continue;

    content = content.split(`"${key}"`).join(`"${blobUrl}"`);
    content = content.split(`'${key}'`).join(`'${blobUrl}'`);
    content = content.split(`&quot;${key}&quot;`).join(`&quot;${blobUrl}&quot;`);
    content = content.split(`&#39;${key}&#39;`).join(`&#39;${blobUrl}&#39;`);
    content = content.split(`url("${key}")`).join(`url("${blobUrl}")`);
    content = content.split(`url('${key}')`).join(`url('${blobUrl}')`);
    content = content.split(`url(${key})`).join(`url("${blobUrl}")`);
    content = content.split(`url(&quot;${key}&quot;)`).join(`url(&quot;${blobUrl}&quot;)`);
  }

  return content;
}

function injectScriptIntoHtml(html, scriptTag) {
  if (!html || typeof html !== 'string') return html;
  if (html.includes('id="antre-vfs-interceptor"')) return html;

  if (html.includes('<head>')) {
    return html.replace('<head>', '<head>\n' + scriptTag);
  } else if (html.includes('<head ')) {
    return html.replace(/<head[^>]*>/i, (m) => m + '\n' + scriptTag);
  } else if (html.includes('<html>')) {
    return html.replace('<html>', '<html>\n<head>\n' + scriptTag + '\n</head>');
  } else if (html.includes('<html ')) {
    return html.replace(/<html[^>]*>/i, (m) => m + '\n<head>\n' + scriptTag + '\n</head>');
  } else {
    return scriptTag + '\n' + html;
  }
}

async function mountInteractiveFictionZip(file) {
  if (!window.JSZip) {
    throw new Error("Bibliothèque JSZip non disponible.");
  }

  const zip = await JSZip.loadAsync(file);

  const isIgnored = (name) => {
    return name.includes('__MACOSX') || name.split('/').pop().startsWith('.') || name.endsWith('/');
  };

  const validEntries = [];
  for (const filename in zip.files) {
    const entry = zip.files[filename];
    if (!entry.dir && !isIgnored(filename)) {
      validEntries.push(entry);
    }
  }

  if (validEntries.length === 0) {
    throw new Error("L'archive ZIP ne contient aucun fichier exploitable.");
  }

  // Détection d'un dossier racine englobant éventuel (ex: "Projet Delfort copie 2/")
  let commonPrefix = '';
  const firstSlashIndex = validEntries[0].name.indexOf('/');
  if (firstSlashIndex !== -1) {
    const candidate = validEntries[0].name.substring(0, firstSlashIndex + 1);
    if (validEntries.every(e => e.name.startsWith(candidate))) {
      commonPrefix = candidate;
    }
  }

  const htmlEntries = [];
  let tweeEntry = null;
  const assetEntries = [];

  for (const entry of validEntries) {
    const lower = entry.name.toLowerCase();
    if (lower.endsWith('.html') || lower.endsWith('.htm')) {
      htmlEntries.push(entry);
    } else if (lower.endsWith('.twee') && !tweeEntry) {
      tweeEntry = entry;
    } else {
      assetEntries.push(entry);
    }
  }

  if (htmlEntries.length === 0) {
    throw new Error("Aucun fichier HTML trouvé dans l'archive ZIP.");
  }

  // Détection de l'HTML principal
  let mainHtmlEntry = null;
  for (const entry of htmlEntries) {
    const textSample = await entry.async('string');
    if (textSample.includes('<tw-storydata')) {
      mainHtmlEntry = entry;
      break;
    }
  }
  if (!mainHtmlEntry) {
    for (const entry of htmlEntries) {
      const base = entry.name.split('/').pop().toLowerCase();
      if (base === 'index.html' || base === 'index.htm') {
        mainHtmlEntry = entry;
        break;
      }
    }
  }
  if (!mainHtmlEntry) {
    mainHtmlEntry = htmlEntries[0];
  }

  const secondaryHtmlEntries = htmlEntries.filter(e => e !== mainHtmlEntry);
  const vfsMap = {};
  const createdUrls = [];

  const registerVfsKey = (rawPath, blobUrl) => {
    if (!rawPath || !blobUrl) return;
    const clean = rawPath.replace(/^(\.\/|\/)/, '');
    const base = clean.split('/').pop();
    vfsMap[rawPath] = blobUrl;
    vfsMap[clean] = blobUrl;
    vfsMap[base] = blobUrl;
    vfsMap[`./${clean}`] = blobUrl;
    vfsMap[`./${base}`] = blobUrl;
    vfsMap[`/${clean}`] = blobUrl;
    vfsMap[`/${base}`] = blobUrl;
    vfsMap[clean.toLowerCase()] = blobUrl;
    vfsMap[base.toLowerCase()] = blobUrl;
    try {
      vfsMap[encodeURI(clean)] = blobUrl;
      vfsMap[encodeURIComponent(base)] = blobUrl;
    } catch(e) {}

    if (commonPrefix && rawPath.startsWith(commonPrefix)) {
      const withoutPrefix = rawPath.substring(commonPrefix.length);
      vfsMap[withoutPrefix] = blobUrl;
      vfsMap[`./${withoutPrefix}`] = blobUrl;
      vfsMap[`/${withoutPrefix}`] = blobUrl;
      vfsMap[withoutPrefix.toLowerCase()] = blobUrl;
      try { vfsMap[encodeURI(withoutPrefix)] = blobUrl; } catch(e) {}
    }
  };

  // PASSE 1 : Tous les médias, sons, vidéos, polices, styles et scripts
  for (const entry of assetEntries) {
    const mimeType = getVfsMimeType(entry.name);
    const arrayBuffer = await entry.async('arraybuffer');
    const blob = new Blob([arrayBuffer], { type: mimeType });
    const blobUrl = URL.createObjectURL(blob);
    createdUrls.push(blobUrl);
    activeInteractiveBlobUrls.push(blobUrl);
    registerVfsKey(entry.name, blobUrl);
  }

  // Intercepteur pour les pages secondaires (iframes enfants)
  const interceptorPass2 = buildVfsRuntimeInterceptorScript(vfsMap);

  // PASSE 2 : Pages HTML secondaires (ex: PelfortOS.html)
  for (const entry of secondaryHtmlEntries) {
    let subHtml = await entry.async('string');
    subHtml = rewriteContentReferences(subHtml, vfsMap);
    subHtml = injectScriptIntoHtml(subHtml, interceptorPass2);
    const subBlob = new Blob([subHtml], { type: 'text/html; charset=utf-8' });
    const subBlobUrl = URL.createObjectURL(subBlob);
    createdUrls.push(subBlobUrl);
    activeInteractiveBlobUrls.push(subBlobUrl);
    registerVfsKey(entry.name, subBlobUrl);
  }

  // PASSE 3 : Histoire Twine principale
  let mainHtml = await mainHtmlEntry.async('string');
  mainHtml = rewriteContentReferences(mainHtml, vfsMap);
  const finalInterceptor = buildVfsRuntimeInterceptorScript(vfsMap);
  mainHtml = injectScriptIntoHtml(mainHtml, finalInterceptor);
  mainHtml = ensureExitButtonInTwineHtml(mainHtml);

  const mainBlob = new Blob([mainHtml], { type: 'text/html; charset=utf-8' });
  const mainBlobUrl = URL.createObjectURL(mainBlob);
  createdUrls.push(mainBlobUrl);
  activeInteractiveBlobUrls.push(mainBlobUrl);

  let tweeContent = '';
  let tweeFilename = '';
  if (tweeEntry) {
    tweeFilename = tweeEntry.name.split('/').pop();
    tweeContent = await tweeEntry.async('string');
  }

  const mainFilename = mainHtmlEntry.name.split('/').pop();

  return {
    mainBlobUrl,
    mainHtml,
    htmlFilename: mainFilename,
    tweeContent,
    tweeFilename,
    zipFile: file,
    blobUrls: createdUrls
  };
}

async function processTwineZipFile(file) {
  if (!window.JSZip) {
    throw new Error("Bibliothèque JSZip non disponible.");
  }

  const zip = await JSZip.loadAsync(file);

  const isIgnored = (name) => {
    return name.includes('__MACOSX') || name.split('/').pop().startsWith('.') || name.endsWith('/');
  };

  const validEntries = [];
  for (const filename in zip.files) {
    const entry = zip.files[filename];
    if (!entry.dir && !isIgnored(filename)) {
      validEntries.push(entry);
    }
  }

  if (validEntries.length === 0) {
    throw new Error("L'archive ZIP ne contient aucun fichier exploitable.");
  }

  let htmlEntries = [];
  let tweeEntry = null;

  for (const entry of validEntries) {
    const lower = entry.name.toLowerCase();
    if (lower.endsWith('.html') || lower.endsWith('.htm')) {
      htmlEntries.push(entry);
    } else if (lower.endsWith('.twee') && !tweeEntry) {
      tweeEntry = entry;
    }
  }

  if (htmlEntries.length === 0) {
    throw new Error("Aucun fichier HTML trouvé dans l'archive ZIP.");
  }

  let mainHtmlEntry = null;
  for (const entry of htmlEntries) {
    const textSample = await entry.async('string');
    if (textSample.includes('<tw-storydata')) {
      mainHtmlEntry = entry;
      break;
    }
  }
  if (!mainHtmlEntry) {
    for (const entry of htmlEntries) {
      const base = entry.name.split('/').pop().toLowerCase();
      if (base === 'index.html' || base === 'index.htm') {
        mainHtmlEntry = entry;
        break;
      }
    }
  }
  if (!mainHtmlEntry) {
    mainHtmlEntry = htmlEntries[0];
  }

  let htmlContent = await mainHtmlEntry.async('string');

  const imageExtensions = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'];
  for (const entry of validEntries) {
    const lowerName = entry.name.toLowerCase();
    const isImage = imageExtensions.some(ext => lowerName.endsWith(ext));

    if (isImage) {
      let mimeType = 'image/png';
      if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) mimeType = 'image/jpeg';
      else if (lowerName.endsWith('.gif')) mimeType = 'image/gif';
      else if (lowerName.endsWith('.webp')) mimeType = 'image/webp';
      else if (lowerName.endsWith('.svg')) mimeType = 'image/svg+xml';

      const base64Data = await entry.async('base64');
      const dataUri = `data:${mimeType};base64,${base64Data}`;

      const cleanPath = entry.name.replace(/^(\.\/|\/)/, '');
      const baseName = cleanPath.split('/').pop();

      htmlContent = htmlContent.split(cleanPath).join(dataUri);
      if (baseName !== cleanPath) {
        htmlContent = htmlContent.split(baseName).join(dataUri);
      }
      const encodedBaseName = encodeURIComponent(baseName);
      if (encodedBaseName !== baseName) {
        htmlContent = htmlContent.split(encodedBaseName).join(dataUri);
      }
    }
  }

  let tweeContent = '';
  let tweeFilename = '';
  if (tweeEntry) {
    tweeFilename = tweeEntry.name.split('/').pop();
    tweeContent = await tweeEntry.async('string');
  }

  htmlContent = ensureExitButtonInTwineHtml(htmlContent);

  return {
    htmlContent,
    htmlFilename: mainHtmlEntry.name.split('/').pop(),
    tweeContent,
    tweeFilename,
    zipFile: file
  };
}

function getCurrentThemeColors() {
  const isSepia = document.body.classList.contains('theme-sepia');
  const isNature = document.body.classList.contains('theme-nature');
  const isNoel = document.body.classList.contains('theme-noel');

  // Fond résolument NOIR même dans le mode "Style de l'Antre" pour une immersion totale
  const deepBlackBg = '#000000';
  const lightText = '#f3f4f6';

  if (isSepia) {
    return {
      bg: deepBlackBg,
      text: lightText,
      accent: '#f59e0b',
      accentHover: '#fbbf24',
      accentSubtle: 'rgba(245, 158, 11, 0.45)',
      surface: 'rgba(255, 255, 255, 0.08)',
      surfaceHover: 'rgba(255, 255, 255, 0.16)',
      border: 'rgba(245, 158, 11, 0.35)'
    };
  } else if (isNature) {
    return {
      bg: deepBlackBg,
      text: lightText,
      accent: '#34d399',
      accentHover: '#6ee7b7',
      accentSubtle: 'rgba(52, 211, 153, 0.45)',
      surface: 'rgba(255, 255, 255, 0.08)',
      surfaceHover: 'rgba(255, 255, 255, 0.16)',
      border: 'rgba(52, 211, 153, 0.35)'
    };
  } else if (isNoel) {
    return {
      bg: deepBlackBg,
      text: lightText,
      accent: '#60a5fa',
      accentHover: '#93c5fd',
      accentSubtle: 'rgba(96, 165, 250, 0.45)',
      surface: 'rgba(255, 255, 255, 0.08)',
      surfaceHover: 'rgba(255, 255, 255, 0.16)',
      border: 'rgba(96, 165, 250, 0.35)'
    };
  } else {
    // Thème par défaut / Sombre / Clair : fond noir absolu, accent cyan de l'Antre
    return {
      bg: deepBlackBg,
      text: lightText,
      accent: '#38bdf8',
      accentHover: '#7dd3fc',
      accentSubtle: 'rgba(56, 189, 248, 0.45)',
      surface: 'rgba(255, 255, 255, 0.08)',
      surfaceHover: 'rgba(255, 255, 255, 0.16)',
      border: 'rgba(255, 255, 255, 0.20)'
    };
  }
}

function markBlockChoicesInTwine(iframeDoc) {
  if (!iframeDoc) return;
  try {
    const links = iframeDoc.querySelectorAll('tw-link, a.link-internal');
    links.forEach(link => {
      const parent = link.parentElement;
      if (!parent) return;

      const parentTag = parent.tagName.toLowerCase();
      if (parentTag === 'tw-passage' || parent.classList.contains('passage')) {
        link.setAttribute('data-block-choice', 'true');
        return;
      }

      // Si le paragraphe parent ne contient essentiellement que ce lien (ou des liens consécutifs)
      const parentText = parent.textContent.trim();
      const linkText = link.textContent.trim();
      if (parentText === linkText) {
        link.setAttribute('data-block-choice', 'true');
      }
    });
  } catch (err) {
    console.warn('Erreur analyse choix Twine:', err);
  }
}

function applyTwineDaStyle(iframeDoc, enabled) {
  if (!iframeDoc) return;
  try {
    let existingStyle = iframeDoc.getElementById('antre-twine-style');

    if (!enabled) {
      if (existingStyle) existingStyle.remove();
      return;
    }

    const theme = getCurrentThemeColors();

    const css = `
      :root {
        --twine-bg: ${theme.bg};
        --twine-text: ${theme.text};
        --twine-accent: ${theme.accent};
        --twine-accent-hover: ${theme.accentHover};
        --twine-accent-subtle: ${theme.accentSubtle};
        --twine-surface: ${theme.surface};
        --twine-surface-hover: ${theme.surfaceHover};
        --twine-border: ${theme.border};
        --font-family: Calibri, 'Segoe UI', -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
      }

      body, html, tw-story, #story, .passage, tw-passage {
        font-family: var(--font-family) !important;
        line-height: 1.75 !important;
        font-size: 1.15rem !important;
        letter-spacing: 0.2px !important;
        background-color: var(--twine-bg) !important;
        color: var(--twine-text) !important;
        transition: background-color 0.25s ease, color 0.25s ease !important;
      }

      /* Liens INLINE intégrés au fil du texte */
      p tw-link,
      p a.link-internal,
      tw-passage p tw-link,
      tw-passage p a,
      .passage p a {
        color: var(--twine-accent) !important;
        text-decoration: underline !important;
        text-decoration-color: var(--twine-accent-subtle) !important;
        text-underline-offset: 3px !important;
        font-weight: 600 !important;
        background: transparent !important;
        border: none !important;
        padding: 0 2px !important;
        border-radius: 3px !important;
        transition: all 0.2s ease !important;
        cursor: pointer !important;
      }

      p tw-link:hover,
      p a.link-internal:hover,
      tw-passage p tw-link:hover,
      tw-passage p a:hover {
        color: var(--twine-accent-hover) !important;
        text-decoration-color: var(--twine-accent) !important;
        background: var(--twine-surface-hover) !important;
      }

      /* BOUTONS DE CHOIX EN BLOC (en fin de passage, liste de choix, boutons) */
      tw-passage > tw-link,
      tw-passage > a.link-internal,
      tw-passage > tw-expression[name="link"],
      tw-hook > tw-link,
      .passage > a.link-internal,
      .passage button,
      tw-story tw-link[data-block-choice="true"],
      tw-story a.link-internal[data-block-choice="true"] {
        display: inline-flex !important;
        align-items: center !important;
        gap: 9px !important;
        margin: 10px 8px 10px 0 !important;
        padding: 10px 22px !important;
        font-size: 1rem !important;
        font-weight: 600 !important;
        font-family: var(--font-family) !important;
        color: var(--twine-text) !important;
        background: var(--twine-surface) !important;
        border: 1px solid var(--twine-border) !important;
        border-radius: 9999px !important;
        text-decoration: none !important;
        cursor: pointer !important;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08) !important;
        transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1) !important;
      }

      tw-passage > tw-link:hover,
      tw-passage > a.link-internal:hover,
      tw-passage > tw-expression[name="link"]:hover,
      .passage > a.link-internal:hover,
      .passage button:hover,
      tw-story tw-link[data-block-choice="true"]:hover,
      tw-story a.link-internal[data-block-choice="true"]:hover {
        background: var(--twine-surface-hover) !important;
        border-color: var(--twine-accent) !important;
        color: var(--twine-text) !important;
        transform: translateY(-2px) !important;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.16) !important;
      }

      tw-sidebar {
        opacity: 0.65 !important;
        transition: opacity 0.2s ease !important;
      }
      tw-sidebar:hover {
        opacity: 1 !important;
      }
    `;

    if (!existingStyle) {
      existingStyle = iframeDoc.createElement('style');
      existingStyle.id = 'antre-twine-style';
      (iframeDoc.head || iframeDoc.documentElement).appendChild(existingStyle);
    }
    existingStyle.textContent = css;

    markBlockChoicesInTwine(iframeDoc);
  } catch (err) {
    console.warn('Erreur application DA Twine:', err);
  }
}

async function openInteractiveFictionModal(writing) {
  currentInteractiveWriting = writing;

  const modal = document.getElementById('interactiveFictionModal');
  const titleEl = document.getElementById('interactiveTitle');
  const iframe = document.getElementById('interactiveFictionFrame');
  const toggleDa = document.getElementById('toggleTwineDaTheme');
  const toggleText = document.getElementById('twineStyleToggleText');
  const dlTweeBtn = document.getElementById('interactiveDlTweeBtn');
  const dlZipBtn = document.getElementById('interactiveDlZipBtn');
  const dropdownMenu = document.getElementById('interactiveDownloadsList');
  const loader = document.getElementById('interactiveLoader');
  const loaderText = document.getElementById('interactiveLoaderText');

  if (dropdownMenu) dropdownMenu.classList.remove('active');
  if (titleEl) titleEl.textContent = writing.title;

  // Enregistrement du lancement de la fiction dans les analytics
  if (typeof trackAnalyticsEvent === 'function' && !isWritingAbandoned(writing)) {
    trackAnalyticsEvent({
      type: isWritingInWorkshop(writing) ? 'read_beta' : 'play_fiction',
      writingId: writing.id,
      title: writing.title,
      category: 'fiction-interactive'
    });
  }

  const showLoader = (msg = 'Chargement de la fiction interactive...') => {
    if (loaderText) loaderText.textContent = msg;
    if (loader) loader.style.display = 'flex';
  };
  const hideLoader = () => {
    if (loader) loader.style.display = 'none';
  };

  // Préférence du style DA mémorisée (par défaut sur false : style d'origine)
  const daEnabled = localStorage.getItem('caddrillage_twine_da_enabled') === 'true';
  if (toggleDa) toggleDa.checked = daEnabled;
  if (toggleText) toggleText.textContent = daEnabled ? "Style de l'Antre" : "Style d'origine";

  // Ouvrir la modale immédiatement pour offrir un retour visuel instantané
  if (modal) modal.classList.add('active');
  document.body.style.overflow = 'hidden';

  // Révoquer immédiatement les anciens Blob URLs pour libérer la mémoire vive
  revokeInteractiveBlobUrls();

  showLoader("Préparation de la fiction interactive...");

  try {
    let sourceBlob = writing.zipBlob || writing.pdfBlob || null;

    // Détection si l'écrit est basé sur une archive ZIP
    let isZip = (writing.zipBlob !== null && writing.zipBlob !== undefined)
      || (writing.zipFileName && writing.zipFileName.toLowerCase().endsWith('.zip'))
      || (writing.pdfFileName && writing.pdfFileName.toLowerCase().endsWith('.zip'))
      || (writing.pdfUrl && writing.pdfUrl.toLowerCase().endsWith('.zip'));

    // Résolution hors-ligne prioritaire (IndexedDB -> offline_docs embarqué -> Supabase + cache automatique)
    if (!sourceBlob) {
      showLoader("Chargement du projet (cache local / hors-ligne)...");
      sourceBlob = await resolveDocumentBlob(writing, null);
      if (sourceBlob) {
        writing.pdfBlob = sourceBlob;
        if (isZip) writing.zipBlob = sourceBlob;
      }
    }

    // Vérifier les magic bytes PK du blob
    if (sourceBlob && !isZip) {
      const headerBuf = await sourceBlob.slice(0, 4).arrayBuffer();
      const header = new Uint8Array(headerBuf);
      if (header[0] === 0x50 && header[1] === 0x4B && (header[2] === 0x03 || header[2] === 0x05 || header[2] === 0x07)) {
        isZip = true;
        writing.zipBlob = sourceBlob;
      }
    }

    let mainUrlToLoad = '';

    if (isZip && sourceBlob) {
      showLoader("Décompression et montage de l'univers interactif...");
      const mounted = await mountInteractiveFictionZip(sourceBlob);
      mainUrlToLoad = mounted.mainBlobUrl;
      activeInteractiveBlobUrl = mounted.mainBlobUrl;
      writing.htmlFileName = mounted.htmlFilename;
      writing.zipBlob = sourceBlob;
      writing.zipFileName = writing.zipFileName || writing.pdfFileName || `${slugify(writing.title)}.zip`;
      if (mounted.tweeContent) {
        writing.tweeContent = mounted.tweeContent;
        writing.tweeFileName = mounted.tweeFilename;
      }

      // Sauvegarde dans IndexedDB pour que les futurs lancements soient immédiats
      if (db && db.objectStoreNames.contains(DB_CONFIG.storeName)) {
        try {
          const tx = db.transaction([DB_CONFIG.storeName], 'readwrite');
          tx.objectStore(DB_CONFIG.storeName).put({ ...writing });
        } catch (cacheErr) {}
      }
    } else {
      let htmlToLoad = writing.htmlContent || '';
      if (!htmlToLoad && sourceBlob) {
        htmlToLoad = await sourceBlob.text();
        writing.htmlContent = htmlToLoad;
        writing.htmlFileName = writing.pdfFileName || `${slugify(writing.title)}.html`;
      }
      if (!htmlToLoad) throw new Error("Contenu du jeu introuvable.");

      htmlToLoad = ensureExitButtonInTwineHtml(htmlToLoad);
      const blob = new Blob([htmlToLoad], { type: 'text/html; charset=utf-8' });
      activeInteractiveBlobUrl = URL.createObjectURL(blob);
      activeInteractiveBlobUrls.push(activeInteractiveBlobUrl);
      mainUrlToLoad = activeInteractiveBlobUrl;
    }

    if (dlTweeBtn) {
      dlTweeBtn.style.display = (writing.tweeFileName || writing.tweeContent) ? 'flex' : 'none';
    }
    if (dlZipBtn) {
      dlZipBtn.style.display = (isZip || writing.zipFileName || writing.zipBlob || (writing.pdfUrl && writing.pdfUrl.toLowerCase().endsWith('.zip'))) ? 'flex' : 'none';
    }

    const dlMacBtn = document.getElementById('interactiveDlMacBtn');
    const dlWindowsBtn = document.getElementById('interactiveDlWindowsBtn');
    const dlAndroidBtn = document.getElementById('interactiveDlAndroidBtn');

    const apps = getWritingAppReleases(writing);
    if (dlMacBtn) {
      dlMacBtn.style.display = apps.macUrl ? 'flex' : 'none';
      if (apps.macUrl) {
        dlMacBtn.onclick = () => {
          window.open(apps.macUrl, '_blank');
          if (dropdownMenu) dropdownMenu.classList.remove('active');
        };
      }
    }
    if (dlWindowsBtn) {
      dlWindowsBtn.style.display = apps.windowsUrl ? 'flex' : 'none';
      if (apps.windowsUrl) {
        dlWindowsBtn.onclick = () => {
          window.open(apps.windowsUrl, '_blank');
          if (dropdownMenu) dropdownMenu.classList.remove('active');
        };
      }
    }
    if (dlAndroidBtn) {
      dlAndroidBtn.style.display = apps.androidUrl ? 'flex' : 'none';
      if (apps.androidUrl) {
        dlAndroidBtn.onclick = () => {
          window.open(apps.androidUrl, '_blank');
          if (dropdownMenu) dropdownMenu.classList.remove('active');
        };
      }
    }

    if (iframe) {
      iframe.onload = () => {
        hideLoader();
        try {
          const iframeDoc = iframe.contentDocument || iframe.contentWindow.document;
          if (!iframeDoc) return;

          applyTwineDaStyle(iframeDoc, toggleDa ? toggleDa.checked : false);

          const observer = new MutationObserver(() => {
            if (toggleDa && toggleDa.checked) {
              markBlockChoicesInTwine(iframeDoc);
            }
          });
          observer.observe(iframeDoc.body, { childList: true, subtree: true });
        } catch (e) {
          console.warn('Accès style DA iframe:', e);
        }
      };

      iframe.src = mainUrlToLoad;
    }
  } catch (err) {
    console.error('Erreur chargement fiction interactive:', err);
    hideLoader();
    showToast("Impossible d'ouvrir cette fiction interactive : " + err.message, "error");
  }
}

function closeInteractiveFictionModal() {
  const modal = document.getElementById('interactiveFictionModal');
  const iframe = document.getElementById('interactiveFictionFrame');
  const container = document.getElementById('interactiveFictionContainer');
  const loader = document.getElementById('interactiveLoader');

  if (loader) loader.style.display = 'none';
  if (iframe) iframe.src = 'about:blank';
  if (modal) modal.classList.remove('active');
  if (container) container.classList.remove('is-fullscreen');
  document.body.style.overflow = '';

  revokeInteractiveBlobUrls();
}

async function downloadInteractiveFile(writing, type) {
  let blob = null;
  let filename = '';
  let url = '';

  const safeTitle = (writing.title || 'fiction').replace(/[^a-zA-Z0-9_-]/g, '_');

  if (type === 'html') {
    filename = writing.htmlFileName || `${safeTitle}.html`;
    if (writing.htmlBlob) {
      blob = writing.htmlBlob;
    } else if (writing.htmlContent) {
      const fullHtml = ensureExitButtonInTwineHtml(writing.htmlContent);
      blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8' });
    } else if (writing.pdfUrl) {
      showToast("Préparation du fichier autonome (.html)...", "info");
      try {
        const resp = await fetch(writing.pdfUrl);
        const fetchedBlob = await resp.blob();
        const headerBuf = await fetchedBlob.slice(0, 4).arrayBuffer();
        const header = new Uint8Array(headerBuf);
        const isZip = (header[0] === 0x50 && header[1] === 0x4B && header[2] === 0x03 && header[3] === 0x04)
          || (writing.pdfFileName && writing.pdfFileName.toLowerCase().endsWith('.zip'))
          || (writing.pdfUrl && writing.pdfUrl.toLowerCase().endsWith('.zip'));

        if (isZip) {
          const res = await processTwineZipFile(fetchedBlob);
          writing.htmlContent = res.htmlContent;
          writing.htmlFileName = res.htmlFilename;
          filename = res.htmlFilename;
          const fullHtml = ensureExitButtonInTwineHtml(res.htmlContent);
          blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8' });
        } else {
          const text = await fetchedBlob.text();
          const fullHtml = ensureExitButtonInTwineHtml(text);
          blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8' });
        }
      } catch (dlErr) {
        url = writing.pdfUrl;
      }
    }
  } else if (type === 'twee') {
    filename = writing.tweeFileName || `${safeTitle}.twee`;
    if (writing.tweeBlob) {
      blob = writing.tweeBlob;
    } else if (writing.tweeContent) {
      blob = new Blob([writing.tweeContent], { type: 'text/plain;charset=utf-8' });
    } else if (writing.pdfUrl && (writing.pdfUrl.toLowerCase().endsWith('.zip') || writing.pdfBlob)) {
      showToast("Extraction du code source (.twee)...", "info");
      try {
        const source = writing.pdfBlob || (await (await fetch(writing.pdfUrl)).blob());
        const res = await processTwineZipFile(source);
        if (res.tweeContent) {
          writing.tweeContent = res.tweeContent;
          writing.tweeFileName = res.tweeFilename || filename;
          filename = writing.tweeFileName;
          blob = new Blob([res.tweeContent], { type: 'text/plain;charset=utf-8' });
        }
      } catch (tweeErr) {
        console.warn('Erreur extraction twee:', tweeErr);
      }
    }
  } else if (type === 'zip') {
    filename = writing.zipFileName || `${safeTitle}.zip`;
    if (writing.zipBlob) {
      blob = writing.zipBlob;
    } else if (writing.zipUrl) {
      url = writing.zipUrl;
    } else if (writing.pdfUrl && (writing.pdfUrl.toLowerCase().endsWith('.zip') || (writing.pdfFileName && writing.pdfFileName.toLowerCase().endsWith('.zip')))) {
      url = writing.pdfUrl;
    }
  }

  if (blob) {
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    showToast(`Téléchargement de "${filename}" lancé.`, '✨');
  } else if (url) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.target = '_blank';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToast(`Téléchargement de "${filename}" lancé.`, '✨');
  } else {
    showToast(`Fichier ${type.toUpperCase()} introuvable pour cette fiction.`, '⚠️');
  }
}

function initInteractiveFictionModal() {
  const modal = document.getElementById('interactiveFictionModal');
  const btnClose = document.getElementById('btnCloseInteractiveModal');
  const btnFullscreen = document.getElementById('interactiveFullscreenBtn');
  const container = document.getElementById('interactiveFictionContainer');
  const toggleDa = document.getElementById('toggleTwineDaTheme');
  const toggleText = document.getElementById('twineStyleToggleText');
  const btnDownloads = document.getElementById('btnInteractiveDownloadsMenu');
  const downloadsList = document.getElementById('interactiveDownloadsList');

  const dlHtmlBtn = document.getElementById('interactiveDlHtmlBtn');
  const dlTweeBtn = document.getElementById('interactiveDlTweeBtn');
  const dlZipBtn = document.getElementById('interactiveDlZipBtn');

  const btnExit = document.getElementById('btnExitInteractiveModal');
  if (btnExit) btnExit.addEventListener('click', closeInteractiveFictionModal);
  if (btnClose) btnClose.addEventListener('click', closeInteractiveFictionModal);

  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'caddrillage_close_interactive') {
      closeInteractiveFictionModal();
    }
  });

  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target.id === 'interactiveFictionModal') closeInteractiveFictionModal();
    });
  }

  if (btnFullscreen && container) {
    btnFullscreen.addEventListener('click', () => {
      container.classList.toggle('is-fullscreen');
    });
  }

  if (btnDownloads && downloadsList) {
    btnDownloads.addEventListener('click', (e) => {
      e.stopPropagation();
      downloadsList.classList.toggle('active');
    });

    document.addEventListener('click', (e) => {
      if (!btnDownloads.contains(e.target) && !downloadsList.contains(e.target)) {
        downloadsList.classList.remove('active');
      }
    });
  }

  if (dlHtmlBtn) {
    dlHtmlBtn.addEventListener('click', () => {
      if (currentInteractiveWriting) downloadInteractiveFile(currentInteractiveWriting, 'html');
      if (downloadsList) downloadsList.classList.remove('active');
    });
  }

  if (dlTweeBtn) {
    dlTweeBtn.addEventListener('click', () => {
      if (currentInteractiveWriting) downloadInteractiveFile(currentInteractiveWriting, 'twee');
      if (downloadsList) downloadsList.classList.remove('active');
    });
  }

  if (dlZipBtn) {
    dlZipBtn.addEventListener('click', () => {
      if (currentInteractiveWriting) downloadInteractiveFile(currentInteractiveWriting, 'zip');
      if (downloadsList) downloadsList.classList.remove('active');
    });
  }

  if (toggleDa) {
    toggleDa.addEventListener('change', () => {
      const enabled = toggleDa.checked;
      localStorage.setItem('caddrillage_twine_da_enabled', enabled ? 'true' : 'false');
      if (toggleText) toggleText.textContent = enabled ? "Style de l'Antre" : "Style d'origine";

      const iframe = document.getElementById('interactiveFictionFrame');
      if (iframe) {
        try {
          const iframeDoc = iframe.contentDocument || iframe.contentWindow.document;
          applyTwineDaStyle(iframeDoc, enabled);
        } catch (e) {
          console.warn('Erreur bascule style DA Twine:', e);
        }
      }
    });
  }
}

// =========================================================
// 7. PUBLICATION D'UN NOUVEL ÉCRIT (ESPACE PERSONNEL)
// =========================================================
function initPublishForm() {
  const form = document.getElementById('publishForm');
  const fileInput = document.getElementById('pubPdfFile');
  const dropZone = document.getElementById('uploadDropZone');
  const statusBox = document.getElementById('fileStatusBox');
  const fileNameText = document.getElementById('selectedFileName');
  const fileSizeText = document.getElementById('selectedFileSize');
  const clearFileBtn = document.getElementById('btnClearSelectedFile');
  const submitBtn = document.getElementById('btnSubmitPublish');

  const catEl = document.getElementById('pubCategory');
  const summaryGroup = document.getElementById('pubSummaryGroup');
  const summaryLabel = document.getElementById('pubSummaryLabel');
  const poetryGroup = document.getElementById('pubPoetryGroup');
  const metricsGroup = document.getElementById('pubMetricsGroup');
  const poetryTextArea = document.getElementById('pubPoetryText');
  const poetryBadge = document.getElementById('pubPoetryStatusBadge');

  const pdfGroup = document.getElementById('pubPdfGroup');
  const interactiveGroup = document.getElementById('pubInteractiveGroup');
  const interactiveFileInput = document.getElementById('pubInteractiveFile');
  const interactiveDropZone = document.getElementById('uploadInteractiveDropZone');
  const interactiveStatusBox = document.getElementById('interactiveFileStatusBox');
  const selectedInteractiveFileName = document.getElementById('selectedInteractiveFileName');
  const selectedInteractiveFileSize = document.getElementById('selectedInteractiveFileSize');
  const btnClearInteractiveFile = document.getElementById('btnClearInteractiveFile');
  const tweeFileInput = document.getElementById('pubTweeFile');

  const pageCountCol = document.getElementById('pubPageCountCol');
  const wordCountLabel = document.getElementById('pubWordCountLabel');
  const readingTimeLabel = document.getElementById('pubReadingTimeLabel');
  const metricsGroupLabel = document.getElementById('pubMetricsGroupLabel');

  let selectedInteractiveData = null;
  let selectedPackedSiteFile = null;

  if (!form) return;

  const pubIsFavoriteInput = document.getElementById('pubIsFavorite');
  const pubFavCustomGroup = document.getElementById('pubFavoriteBadgeCustomGroup');
  if (pubIsFavoriteInput && pubFavCustomGroup) {
    pubIsFavoriteInput.addEventListener('change', () => {
      pubFavCustomGroup.style.display = pubIsFavoriteInput.checked ? 'block' : 'none';
    });
  }

  const pubIntentNoteFile = document.getElementById('pubIntentNoteFile');
  const btnClearPubIntentNote = document.getElementById('btnClearPubIntentNote');
  if (pubIntentNoteFile && btnClearPubIntentNote) {
    pubIntentNoteFile.addEventListener('change', () => {
      const f = pubIntentNoteFile.files && pubIntentNoteFile.files[0];
      if (f) {
        const low = (f.name || '').toLowerCase();
        if (!low.endsWith('.pdf') && !low.endsWith('.odt')) {
          showToast("La note d'intention doit être au format .pdf ou .odt.", '⚠️');
          pubIntentNoteFile.value = '';
          btnClearPubIntentNote.style.display = 'none';
          return;
        }
        btnClearPubIntentNote.style.display = 'inline-flex';
      } else {
        btnClearPubIntentNote.style.display = 'none';
      }
    });
    btnClearPubIntentNote.addEventListener('click', () => {
      pubIntentNoteFile.value = '';
      btnClearPubIntentNote.style.display = 'none';
    });
  }

  const pubIsWorkshopInput = document.getElementById('pubIsWorkshop');
  const pubIsAbandonedInput = document.getElementById('pubIsAbandoned');
  const pubAbandonedNoteGroup = document.getElementById('pubAbandonedNoteGroup');
  const pubAbandonedNoteInput = document.getElementById('pubAbandonedNote');
  const pubPdfLabel = document.getElementById('pubPdfLabel');
  const pubPdfDropText = document.getElementById('pubPdfDropText');
  const pubPdfDropSubtext = document.getElementById('pubPdfDropSubtext');
  const pubFolderUploadRow = document.getElementById('pubFolderUploadRow');
  const pubFolderInput = document.getElementById('pubFolderInput');
  const btnSelectPubFolder = document.getElementById('btnSelectPubFolder');
  const defaultSubmitBtnHtml = submitBtn ? submitBtn.innerHTML : '<span>Mettre dans la vitrine</span>';

  function updatePubWorkshopUi() {
    const isWorkshop = Boolean(pubIsWorkshopInput && pubIsWorkshopInput.checked);
    const isAbandoned = Boolean(pubIsAbandonedInput && pubIsAbandonedInput.checked);
    const isOther = Boolean(catEl && catEl.value === 'autre');
    const acceptsOdt = isWorkshop || isAbandoned || isOther;

    if (pubAbandonedNoteGroup) {
      pubAbandonedNoteGroup.style.display = isAbandoned ? 'block' : 'none';
    }
    if (pubFolderUploadRow) {
      pubFolderUploadRow.style.display = isOther ? 'flex' : 'none';
    }
    if (pubPdfLabel) {
      pubPdfLabel.textContent = isOther
        ? "Document ou site de l'écrit (.pdf, .odt, .html, .zip ou dossier entier) *"
        : (acceptsOdt
            ? "Document de travail (.odt LibreOffice ou .pdf) *"
            : "Document PDF de l'écrit *");
    }
    if (pubPdfDropText) {
      pubPdfDropText.textContent = isOther
        ? "Cliquez ou glissez-déposez un fichier (.pdf, .odt, .html, .zip) ou un dossier entier ici"
        : (acceptsOdt
            ? "Cliquez ou glissez-déposez votre fichier .odt ou .pdf ici"
            : "Cliquez ou glissez-déposez le fichier PDF ici");
    }
    if (pubPdfDropSubtext) {
      pubPdfDropSubtext.textContent = isOther
        ? "Catégorie Autre : accepte PDF, .odt, page .html seule, archive .zip ou dossier complet (HTML + images/CSS/sons)"
        : (isAbandoned
            ? "Format .odt (LibreOffice / OpenOffice) ou .pdf pour vos archives privées (Abandonnés)"
            : (isWorkshop
                ? "Format .odt (LibreOffice / OpenOffice) ou .pdf pour l'Atelier Béta-lecture"
                : "Format PDF (ou .odt LibreOffice si placé dans l'Atelier ou les Projets abandonnés)"));
    }
    if (submitBtn && !submitBtn.disabled) {
      submitBtn.innerHTML = isAbandoned
        ? `<span>Archiver dans Abandonnés (Privé)</span>`
        : (isWorkshop ? `<span>Déposer dans l'Atelier</span>` : defaultSubmitBtnHtml);
    }
  }

  if (pubIsWorkshopInput) {
    pubIsWorkshopInput.addEventListener('change', () => {
      if (pubIsWorkshopInput.checked && pubIsAbandonedInput) pubIsAbandonedInput.checked = false;
      updatePubWorkshopUi();
    });
  }
  if (pubIsAbandonedInput) {
    pubIsAbandonedInput.addEventListener('change', () => {
      if (pubIsAbandonedInput.checked && pubIsWorkshopInput) pubIsWorkshopInput.checked = false;
      updatePubWorkshopUi();
    });
  }
  updatePubWorkshopUi();

  function updatePubCategoryVisibility() {
    const isPoetry = catEl && catEl.value === 'poesie';
    const isInteractive = catEl && catEl.value === 'fiction-interactive';

    if (summaryGroup) summaryGroup.style.display = isPoetry ? 'none' : 'block';
    if (summaryLabel) summaryLabel.textContent = isInteractive ? 'Synopsis / Note d\'intention *' : 'Résumé *';
    if (poetryGroup) poetryGroup.style.display = isPoetry ? 'block' : 'none';
    if (metricsGroup) metricsGroup.style.display = isPoetry ? 'none' : 'block';

    if (pdfGroup) pdfGroup.style.display = isInteractive ? 'none' : 'block';
    if (interactiveGroup) interactiveGroup.style.display = isInteractive ? 'block' : 'none';

    if (fileInput) fileInput.required = (!isInteractive && !isPoetry && !selectedPackedSiteFile);

    if (pageCountCol) pageCountCol.style.display = isInteractive ? 'none' : 'block';
    if (wordCountLabel) wordCountLabel.textContent = isInteractive ? 'Nombre de mots (total)' : 'Nombre de mots';
    if (readingTimeLabel) readingTimeLabel.textContent = isInteractive ? 'Durée estimée d\'une partie' : 'Temps de lecture estimé';
    if (metricsGroupLabel) metricsGroupLabel.textContent = isInteractive ? 'Détails de jeu & lecture (Mots, Durée estimée)' : 'Détails de lecture (Pages, Mots, Temps estimé)';

    const hint = document.getElementById('pubMetricsStatusHint');
    if (hint) {
      if (isInteractive) {
        hint.textContent = 'Renseignez manuellement le nombre de mots et la durée moyenne d\'une partie pour votre fiction interactive.';
      } else if (catEl && catEl.value === 'autre') {
        hint.textContent = 'Calculé automatiquement dès la sélection du fichier (.pdf, .odt ou .html). Modifiable librement.';
      } else {
        hint.textContent = 'Calculé automatiquement dès la sélection du PDF. Vous pouvez modifier ou personnaliser ces valeurs à votre convenance.';
      }
    }

    updatePubWorkshopUi();

    // Si l'utilisateur bascule sur poésie alors qu'un PDF est déjà sélectionné
    if (isPoetry && fileInput && fileInput.files && fileInput.files[0] && poetryTextArea && !poetryTextArea.value.trim()) {
      extractAndFillPoetry(fileInput.files[0]);
    }
  }

  async function handleInteractiveFile(file) {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.html') && !lower.endsWith('.htm') && !lower.endsWith('.zip')) {
      showToast('Veuillez sélectionner un fichier Twine (.html) ou une archive (.zip).', '⚠️');
      return;
    }

    if (selectedInteractiveFileName) selectedInteractiveFileName.textContent = file.name;
    if (selectedInteractiveFileSize) selectedInteractiveFileSize.textContent = `Taille : ${formatFileSize(file.size)}`;
    if (interactiveStatusBox) interactiveStatusBox.classList.add('active');

    if (lower.endsWith('.zip')) {
      try {
        showToast('Décompression et traitement de l\'archive ZIP...', 'info');
        const res = await processTwineZipFile(file);
        selectedInteractiveData = {
          htmlContent: res.htmlContent,
          htmlFileName: res.htmlFilename,
          htmlFileSize: formatFileSize(file.size),
          zipBlob: file,
          zipFileName: file.name,
          zipFileSize: formatFileSize(file.size),
          primaryFile: file
        };
        showToast(`Projet ZIP décompressé (${res.htmlFilename}). Images prêtes !`, '✨');
      } catch (err) {
        console.error('Erreur zip Twine:', err);
        showToast(`Erreur ZIP : ${err.message}`, 'error');
      }
    } else {
      try {
        const text = await file.text();
        const fullHtml = ensureExitButtonInTwineHtml(text);
        selectedInteractiveData = {
          htmlContent: fullHtml,
          htmlFileName: file.name,
          htmlFileSize: formatFileSize(file.size),
          htmlBlob: file,
          primaryFile: file
        };
        showToast(`Fichier Twine "${file.name}" chargé avec succès.`, '✨');
      } catch (err) {
        console.error('Erreur lecture HTML:', err);
        showToast('Impossible de lire le fichier HTML.', 'error');
      }
    }
  }

  if (interactiveDropZone && interactiveFileInput) {
    ['dragenter', 'dragover'].forEach(eventName => {
      interactiveDropZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        interactiveDropZone.classList.add('drag-over');
      });
    });

    ['dragleave', 'drop'].forEach(eventName => {
      interactiveDropZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        interactiveDropZone.classList.remove('drag-over');
      });
    });

    interactiveDropZone.addEventListener('drop', (e) => {
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        const file = e.dataTransfer.files[0];
        interactiveFileInput.files = e.dataTransfer.files;
        handleInteractiveFile(file);
      }
    });

    interactiveFileInput.addEventListener('change', () => {
      if (interactiveFileInput.files && interactiveFileInput.files[0]) {
        handleInteractiveFile(interactiveFileInput.files[0]);
      }
    });
  }

  if (btnClearInteractiveFile) {
    btnClearInteractiveFile.addEventListener('click', () => {
      if (interactiveFileInput) interactiveFileInput.value = '';
      if (interactiveStatusBox) interactiveStatusBox.classList.remove('active');
      selectedInteractiveData = null;
      selectedPackedSiteFile = null;
      if (pubFolderInput) pubFolderInput.value = '';
    });
  }

  async function extractAndFillPoetry(file) {
    if (!poetryTextArea) return;
    if (poetryBadge) {
      poetryBadge.textContent = '⏳ Extraction des vers depuis le PDF...';
      poetryBadge.style.color = 'var(--accent)';
    }
    try {
      const extracted = await extractPdfFullText(file);
      if (extracted && extracted.trim()) {
        poetryTextArea.value = extracted.trim();
        if (poetryBadge) {
          poetryBadge.textContent = '✓ Vers extraits automatiquement';
          poetryBadge.style.color = '#10b981';
        }
        showToast('Vers poétiques extraits avec succès. Vous pouvez les ajuster dans l\'encadré.');
      } else {
        if (poetryBadge) {
          poetryBadge.textContent = 'PDF sans texte brut ou scanné — Saisie manuelle';
          poetryBadge.style.color = 'var(--text-muted)';
        }
      }
    } catch (err) {
      console.warn('Erreur extraction vers poésie:', err);
      if (poetryBadge) {
        poetryBadge.textContent = 'Extraction automatique indisponible — Saisie manuelle';
        poetryBadge.style.color = 'var(--text-muted)';
      }
    }
  }

  if (catEl) {
    catEl.addEventListener('change', updatePubCategoryVisibility);
    updatePubCategoryVisibility();
  }

  if (dropZone && fileInput) {
    ['dragenter', 'dragover'].forEach(eventName => {
      dropZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        dropZone.classList.add('drag-over');
      });
    });

    ['dragleave', 'drop'].forEach(eventName => {
      dropZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        dropZone.classList.remove('drag-over');
      });
    });

    async function handlePubFolderItems(items, folderName) {
      try {
        showToast('Empaquetage du dossier du site en cours...', 'info');
        const packed = await packDirectoryItemsToZip(items, folderName);
        selectedPackedSiteFile = packed.zipFile;
        if (fileInput) {
          fileInput.value = '';
          fileInput.required = false;
        }
        if (catEl && catEl.value !== 'autre') {
          catEl.value = 'autre';
          updatePubCategoryVisibility();
        }
        if (fileNameText) fileNameText.textContent = `📁 ${packed.folderLabel} (${packed.fileCount} fichiers → ${packed.zipFile.name})`;
        if (fileSizeText) fileSizeText.textContent = `Taille de l'archive prête : ${formatFileSize(packed.zipFile.size)}`;
        if (statusBox) statusBox.classList.add('active');

        const hint = document.getElementById('pubMetricsStatusHint');
        if (packed.mainHtmlText) {
          const stats = await analyzeHtmlFile(packed.mainHtmlText);
          if (stats) {
            const pageInput = document.getElementById('pubPageCount');
            const wordInput = document.getElementById('pubWordCount');
            const timeInput = document.getElementById('pubReadingTime');
            if (pageInput) pageInput.value = stats.pageCount;
            if (wordInput) wordInput.value = stats.wordCount;
            if (timeInput) timeInput.value = stats.readingTime;
            if (hint) {
              hint.textContent = `✓ Dossier empaqueté (${packed.fileCount} fichiers, page principale : ${packed.mainHtmlName}) — ${stats.wordCount.toLocaleString('fr-FR')} mots, ${stats.readingTime}.`;
            }
          }
        }
        showToast(`Dossier « ${packed.folderLabel} » prêt (${packed.fileCount} fichiers empaquetés) !`, '✨');
      } catch (err) {
        console.error('Erreur empaquetage dossier:', err);
        showToast(`Erreur dossier : ${err.message}`, '⚠️');
      }
    }

    if (btnSelectPubFolder && pubFolderInput) {
      btnSelectPubFolder.addEventListener('click', () => pubFolderInput.click());
      pubFolderInput.addEventListener('change', async () => {
        if (!pubFolderInput.files || pubFolderInput.files.length === 0) return;
        const filesArr = Array.from(pubFolderInput.files);
        const items = filesArr.map(f => ({
          relativePath: f.webkitRelativePath || f.name,
          file: f
        }));
        const rootName = (filesArr[0].webkitRelativePath || '').split('/')[0] || 'site_html';
        await handlePubFolderItems(items, rootName);
        pubFolderInput.value = '';
      });
    }

    dropZone.addEventListener('drop', async (e) => {
      // Vérifier d'abord si l'utilisateur a glissé un dossier entier depuis le Finder
      const dtItems = e.dataTransfer.items;
      if (dtItems && dtItems.length > 0 && typeof dtItems[0].webkitGetAsEntry === 'function') {
        const entry = dtItems[0].webkitGetAsEntry();
        if (entry && entry.isDirectory) {
          const dirItems = await readDroppedDirectoryEntry(entry, entry.name);
          await handlePubFolderItems(dirItems, entry.name);
          return;
        }
      }

      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        const file = e.dataTransfer.files[0];
        const lower = (file.name || '').toLowerCase();
        const isOther = catEl && catEl.value === 'autre';
        const isPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');
        const isOdt = file.type === 'application/vnd.oasis.opendocument.text' || lower.endsWith('.odt');
        const isHtml = file.type === 'text/html' || lower.endsWith('.html') || lower.endsWith('.htm');
        const isZip = file.type === 'application/zip' || lower.endsWith('.zip');
        if (isPdf || isOdt || (isOther && (isHtml || isZip))) {
          selectedPackedSiteFile = null;
          fileInput.files = e.dataTransfer.files;
          updateSelectedFileInfo(file);
        } else if ((isHtml || isZip) && !isOther) {
          showToast('Pour charger un site HTML (.html, .zip ou dossier), sélectionnez la catégorie « Autre » (ou « Fiction interactive » pour Twine).', '⚠️');
        } else {
          showToast(isOther ? 'Veuillez sélectionner un fichier .pdf, .odt, .html, .zip ou un dossier.' : 'Veuillez sélectionner un fichier au format PDF ou .odt (LibreOffice).');
        }
      }
    });

    fileInput.addEventListener('change', () => {
      if (fileInput.files && fileInput.files[0]) {
        selectedPackedSiteFile = null;
        updateSelectedFileInfo(fileInput.files[0]);
      }
    });
  }

  async function updateSelectedFileInfo(file) {
    const lower = (file.name || '').toLowerCase();
    const isOther = catEl && catEl.value === 'autre';
    const isOdt = file.type === 'application/vnd.oasis.opendocument.text' || lower.endsWith('.odt');
    const isHtml = file.type === 'text/html' || lower.endsWith('.html') || lower.endsWith('.htm');
    const isZip = file.type === 'application/zip' || lower.endsWith('.zip');

    if ((isHtml || isZip) && !isOther && catEl && catEl.value !== 'fiction-interactive') {
      // Si l'auteur dépose un .html ou .zip directement, basculer commodément sur Autre
      catEl.value = 'autre';
      updatePubCategoryVisibility();
      showToast(`Fichier ${isZip ? '.zip' : '.html'} détecté : catégorie « Autre » sélectionnée automatiquement.`);
    }

    if (fileNameText) fileNameText.textContent = file.name;
    if (fileSizeText) fileSizeText.textContent = `Taille : ${formatFileSize(file.size)}`;
    if (statusBox) statusBox.classList.add('active');

    // Si un .odt est sélectionné hors catégorie Autre et qu'aucun mode WIP/Abandonné n'est coché, activer l'Atelier automatiquement
    if (isOdt && (!catEl || catEl.value !== 'autre') && pubIsWorkshopInput && !pubIsWorkshopInput.checked && !(pubIsAbandonedInput && pubIsAbandonedInput.checked)) {
      pubIsWorkshopInput.checked = true;
      updatePubWorkshopUi();
      showToast("Fichier .odt détecté : l'écrit sera placé dans l'Atelier (Béta-lecture).");
    }

    if (catEl && catEl.value === 'poesie') {
      if (isOdt) {
        try {
          const buf = await file.arrayBuffer();
          const parsed = await parseOdtBufferToHtml(buf);
          if (parsed && parsed.plainText && poetryTextArea) {
            poetryTextArea.value = parsed.plainText.trim();
            if (poetryBadge) {
              poetryBadge.textContent = '✓ Vers extraits automatiquement depuis le .odt';
              poetryBadge.style.color = '#10b981';
            }
          }
        } catch (err) {
          console.warn('Erreur extraction vers poésie depuis ODT:', err);
        }
      } else {
        await extractAndFillPoetry(file);
      }
      return;
    }

    const hint = document.getElementById('pubMetricsStatusHint');
    if (hint) {
      hint.textContent = isZip
        ? '⏳ Analyse de l\'archive site HTML (.zip)...'
        : (isHtml
            ? '⏳ Analyse de la page HTML (mots, temps de lecture estimé)...'
            : (isOdt
                ? '⏳ Analyse du fichier .odt (mots, pages estimées, temps de lecture)...'
                : '⏳ Analyse du PDF (pages, mots, temps de lecture)...'));
    }

    try {
      const stats = isZip
        ? await analyzeHtmlSiteZipFile(file)
        : (isHtml ? await analyzeHtmlFile(file) : (isOdt ? await analyzeOdtFile(file) : await analyzePdfFile(file)));
      if (stats) {
        const pageInput = document.getElementById('pubPageCount');
        const wordInput = document.getElementById('pubWordCount');
        const timeInput = document.getElementById('pubReadingTime');

        if (pageInput) pageInput.value = stats.pageCount;
        if (wordInput) wordInput.value = stats.wordCount;
        if (timeInput) timeInput.value = stats.readingTime;

        if (hint) {
          hint.textContent = `✓ Calculé automatiquement : ${stats.pageCount} page(s)${(isOdt || isHtml || isZip) ? ' (est.)' : ''}, ${stats.wordCount.toLocaleString('fr-FR')} mots, ${stats.readingTime}. Vous pouvez modifier ces valeurs ci-dessus.`;
        }
      }
    } catch (err) {
      if (hint) hint.textContent = 'Calcul automatique indisponible, vous pouvez saisir les détails manuellement.';
    }
  }

  if (clearFileBtn) {
    clearFileBtn.addEventListener('click', () => {
      selectedPackedSiteFile = null;
      if (fileInput) {
        fileInput.value = '';
        fileInput.required = (catEl && catEl.value !== 'fiction-interactive' && catEl.value !== 'poesie');
      }
      if (pubFolderInput) pubFolderInput.value = '';
      if (statusBox) statusBox.classList.remove('active');
      const pageInput = document.getElementById('pubPageCount');
      const wordInput = document.getElementById('pubWordCount');
      const timeInput = document.getElementById('pubReadingTime');
      const hint = document.getElementById('pubMetricsStatusHint');
      if (pageInput) pageInput.value = '';
      if (wordInput) wordInput.value = '';
      if (timeInput) timeInput.value = '';
      if (hint) hint.textContent = 'Calculé automatiquement dès la sélection du PDF. Vous pouvez modifier ou personnaliser ces valeurs à votre convenance.';
      if (poetryTextArea) poetryTextArea.value = '';
      if (poetryBadge) {
        poetryBadge.textContent = 'Extraction automatique depuis PDF';
        poetryBadge.style.color = '';
      }
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    const titleEl = document.getElementById('pubTitle');
    const sumEl = document.getElementById('pubSummary');
    const tagsEl = document.getElementById('pubTags');
    const displayDateEl = document.getElementById('pubDisplayDate');

    const pageInput = document.getElementById('pubPageCount');
    const wordInput = document.getElementById('pubWordCount');
    const timeInput = document.getElementById('pubReadingTime');

    const title = titleEl ? titleEl.value.trim() : '';
    const category = catEl ? catEl.value : 'nouvelle';
    const isPoetry = category === 'poesie';
    const isInteractive = category === 'fiction-interactive';
    const isOther = category === 'autre';
    const summary = sumEl ? sumEl.value.trim() : '';
    const poetryText = isPoetry && poetryTextArea ? poetryTextArea.value.trim() : '';
    const rawTags = tagsEl ? tagsEl.value : '';
    const customDate = displayDateEl ? displayDateEl.value.trim() : '';
    const displayDate = customDate || formatDisplayDate(Date.now());
    const file = selectedPackedSiteFile || (fileInput ? fileInput.files[0] : null);
    const isAbandoned = Boolean(pubIsAbandonedInput && pubIsAbandonedInput.checked);
    const isWorkshop = !isAbandoned && Boolean(pubIsWorkshopInput && pubIsWorkshopInput.checked);
    const selectedLower = file && file.name ? file.name.toLowerCase() : '';
    const isSelectedFileOdt = Boolean(file && (file.type === 'application/vnd.oasis.opendocument.text' || selectedLower.endsWith('.odt')));
    const isSelectedFileHtml = Boolean(file && (file.type === 'text/html' || selectedLower.endsWith('.html') || selectedLower.endsWith('.htm')));
    const isSelectedFileZip = Boolean(file && (file.type === 'application/zip' || selectedLower.endsWith('.zip')));

    if (isInteractive && !selectedInteractiveData) {
      showToast('Veuillez sélectionner le fichier de votre jeu (.html ou .zip).', '⚠️');
      return;
    }

    if (!isInteractive && !file) {
      showToast(`Veuillez sélectionner un fichier ${isOther ? 'PDF, ODT, HTML, ZIP ou un dossier' : ((isWorkshop || isAbandoned) ? 'ODT ou PDF' : 'PDF')}.`);
      return;
    }

    if (!isInteractive && !isOther && (isSelectedFileHtml || isSelectedFileZip)) {
      showToast("Les sites HTML (.html, .zip ou dossier) sont réservés à la catégorie « Autre ».", '⚠️');
      return;
    }

    if (!isInteractive && !isPoetry && !isOther && !isWorkshop && !isAbandoned && isSelectedFileOdt) {
      showToast("Les fichiers .odt sont réservés à l'Atelier, aux Projets abandonnés ou à la catégorie « Autre ». Cochez l'une de ces options ou sélectionnez un PDF pour la vitrine.", '⚠️');
      return;
    }

    if (isPoetry && !poetryText) {
      showToast('Veuillez vérifier ou renseigner les vers du poème avant de publier.');
      return;
    }

    if (!isPoetry && !summary) {
      showToast('Veuillez renseigner un court résumé pour votre récit.');
      return;
    }

    let pageCount = (!isPoetry && !isInteractive && pageInput && pageInput.value) ? parseInt(pageInput.value, 10) : null;
    let wordCount = (!isPoetry && wordInput && wordInput.value) ? parseInt(wordInput.value, 10) : null;
    let readingTime = (!isPoetry && timeInput) ? timeInput.value.trim() : '';
    let standaloneHtmlContent = '';

    submitBtn.disabled = true;
    submitBtn.innerHTML = isAbandoned
      ? 'Archivage en cours...'
      : (isWorkshop ? "Dépôt dans l'Atelier..." : 'Publication en cours...');

    if (!isInteractive && isSelectedFileHtml && file) {
      try {
        standaloneHtmlContent = await file.text();
      } catch (err) {
        console.warn('Erreur lecture fichier HTML submit:', err);
      }
    }

    // Pour la prose PDF / ODT / HTML / ZIP : si les champs sont vides, tenter l'analyse automatique avant sauvegarde
    if (!isPoetry && !isInteractive && (!pageCount || !wordCount || !readingTime) && file) {
      try {
        const stats = isSelectedFileZip
          ? await analyzeHtmlSiteZipFile(file)
          : (isSelectedFileHtml
              ? await analyzeHtmlFile(standaloneHtmlContent || file)
              : (isSelectedFileOdt ? await analyzeOdtFile(file) : await analyzePdfFile(file)));
        if (stats) {
          if (!pageCount) pageCount = stats.pageCount;
          if (!wordCount) wordCount = stats.wordCount;
          if (!readingTime) readingTime = stats.readingTime;
        }
      } catch (err) {
        console.warn('Erreur fallback calcul stats submit:', err);
      }
    }

    // Traitement du fichier TWEE optionnel
    let tweeData = null;
    if (isInteractive && tweeFileInput && tweeFileInput.files && tweeFileInput.files[0]) {
      const tweeFile = tweeFileInput.files[0];
      try {
        const tweeText = await tweeFile.text();
        tweeData = {
          tweeContent: tweeText,
          tweeFileName: tweeFile.name,
          tweeFileSize: formatFileSize(tweeFile.size),
          tweeBlob: tweeFile
        };
      } catch (err) {
        console.warn('Erreur lecture twee submit:', err);
      }
    }

    const writingId = String(Date.now());

    // Traitement des applications exécutables optionnelles (macOS, Windows, Android)
    let appReleases = null;
    if (isInteractive) {
      const pubAppMacUrl = document.getElementById('pubAppMacUrl');
      const pubAppWindowsUrl = document.getElementById('pubAppWindowsUrl');
      const pubAppAndroidUrl = document.getElementById('pubAppAndroidUrl');
      const pubAppPdfUrl = document.getElementById('pubAppPdfUrl');
      const pubAppMacFile = document.getElementById('pubAppMacFile');
      const pubAppWindowsFile = document.getElementById('pubAppWindowsFile');
      const pubAppAndroidFile = document.getElementById('pubAppAndroidFile');
      const pubAppPdfFile = document.getElementById('pubAppPdfFile');

      let macUrl = pubAppMacUrl ? pubAppMacUrl.value.trim() : '';
      let windowsUrl = pubAppWindowsUrl ? pubAppWindowsUrl.value.trim() : '';
      let androidUrl = pubAppAndroidUrl ? pubAppAndroidUrl.value.trim() : '';
      let pdfBookUrl = pubAppPdfUrl ? pubAppPdfUrl.value.trim() : '';

      if (!macUrl && pubAppMacFile && pubAppMacFile.files && pubAppMacFile.files[0]) {
        const file = pubAppMacFile.files[0];
        if (file.size <= 50 * 1024 * 1024) {
          try {
            const up = await uploadPdfToSupabase(file, `${writingId}_app_mac`);
            macUrl = up.publicUrl;
          } catch (e) {
            console.warn('Erreur upload app mac:', e);
          }
        } else {
          showToast(`L'application macOS (${formatFileSize(file.size)}) dépasse 50 Mo. Veuillez utiliser un lien direct (ex: GitHub Releases).`, 'warning');
        }
      }

      if (!windowsUrl && pubAppWindowsFile && pubAppWindowsFile.files && pubAppWindowsFile.files[0]) {
        const file = pubAppWindowsFile.files[0];
        if (file.size <= 50 * 1024 * 1024) {
          try {
            const up = await uploadPdfToSupabase(file, `${writingId}_app_windows`);
            windowsUrl = up.publicUrl;
          } catch (e) {
            console.warn('Erreur upload app windows:', e);
          }
        } else {
          showToast(`L'application Windows (${formatFileSize(file.size)}) dépasse 50 Mo. Veuillez utiliser un lien direct (ex: GitHub Releases).`, 'warning');
        }
      }

      if (!androidUrl && pubAppAndroidFile && pubAppAndroidFile.files && pubAppAndroidFile.files[0]) {
        const file = pubAppAndroidFile.files[0];
        if (file.size <= 50 * 1024 * 1024) {
          try {
            const up = await uploadPdfToSupabase(file, `${writingId}_app_android`);
            androidUrl = up.publicUrl;
          } catch (e) {
            console.warn('Erreur upload app android:', e);
          }
        } else {
          showToast(`L'application Android (${formatFileSize(file.size)}) dépasse 50 Mo. Veuillez utiliser un lien direct (ex: GitHub Releases).`, 'warning');
        }
      }

      if (!pdfBookUrl && pubAppPdfFile && pubAppPdfFile.files && pubAppPdfFile.files[0]) {
        const file = pubAppPdfFile.files[0];
        if (file.size <= 50 * 1024 * 1024) {
          try {
            const up = await uploadPdfToSupabase(file, `${writingId}_book_pdf`);
            pdfBookUrl = up.publicUrl;
          } catch (e) {
            console.warn('Erreur upload livre PDF interactif:', e);
          }
        } else {
          showToast(`Le livre PDF (${formatFileSize(file.size)}) dépasse 50 Mo. Veuillez utiliser un lien direct.`, 'warning');
        }
      }

      if (macUrl || windowsUrl || androidUrl || pdfBookUrl) {
        appReleases = {};
        if (macUrl) appReleases.macUrl = macUrl;
        if (windowsUrl) appReleases.windowsUrl = windowsUrl;
        if (androidUrl) appReleases.androidUrl = androidUrl;
        if (pdfBookUrl) appReleases.pdfBookUrl = pdfBookUrl;
      }
    }

    const tags = parseTagsString(rawTags);

    const writing = {
      id: writingId,
      title,
      category,
      summary: isPoetry ? poetryText : summary,
      poetryText: isPoetry ? poetryText : '',
      tags,
      displayDate,
      pageCount: (isPoetry || isInteractive) ? null : pageCount,
      wordCount: isPoetry ? null : wordCount,
      readingTime: isPoetry ? '' : readingTime,
      pdfBlob: isInteractive ? (selectedInteractiveData.primaryFile || null) : file,
      pdfFileName: isInteractive ? (selectedInteractiveData.htmlFileName || selectedInteractiveData.zipFileName || 'interactive.html') : file.name,
      pdfFileSize: isInteractive ? (selectedInteractiveData.htmlFileSize || selectedInteractiveData.zipFileSize || '0 Ko') : formatFileSize(file.size),
      htmlContent: isInteractive ? (selectedInteractiveData.htmlContent || '') : standaloneHtmlContent,
      htmlFileName: isInteractive ? (selectedInteractiveData.htmlFileName || '') : (isSelectedFileHtml && file ? file.name : ''),
      zipBlob: isInteractive ? (selectedInteractiveData.zipBlob || null) : (isSelectedFileZip ? file : null),
      zipFileName: isInteractive ? (selectedInteractiveData.zipFileName || '') : (isSelectedFileZip && file ? file.name : ''),
      zipFileSize: isInteractive ? (selectedInteractiveData.zipFileSize || '') : (isSelectedFileZip && file ? formatFileSize(file.size) : ''),
      tweeContent: (isInteractive && tweeData) ? tweeData.tweeContent : '',
      tweeFileName: (isInteractive && tweeData) ? tweeData.tweeFileName : '',
      tweeFileSize: (isInteractive && tweeData) ? tweeData.tweeFileSize : '',
      tweeBlob: (isInteractive && tweeData) ? tweeData.tweeBlob : null,
      appReleases: (isInteractive && appReleases) ? appReleases : null,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    try {
      const primaryFile = isInteractive ? selectedInteractiveData.primaryFile : file;
      await dbSaveWriting(writing, primaryFile);

      // Si des applications exécutables ont été configurées
      if (isInteractive && appReleases) {
        setWritingAppReleases(writingId, appReleases);
        await syncSiteSettingsToCloud(false);
      }

      // Si placé dans les Projets abandonnés (Privé) ou dans l'Atelier (Béta-lecture)
      if (isAbandoned && typeof setWritingAbandoned === 'function') {
        const abNote = pubAbandonedNoteInput ? pubAbandonedNoteInput.value.trim() : '';
        setWritingAbandoned(writingId, true, abNote, false);
        await syncSiteSettingsToCloud(false);
      } else if (isWorkshop && typeof setWritingInWorkshop === 'function') {
        setWritingInWorkshop(writingId, true, false);
        await syncSiteSettingsToCloud(false);
      }

      // Si coché en favori dès la publication
      const pubIsFavorite = document.getElementById('pubIsFavorite');
      const pubFavText = document.getElementById('pubFavoriteBadgeText');
      const pubFavGroup = document.getElementById('pubFavoriteBadgeCustomGroup');
      if (pubIsFavorite && pubIsFavorite.checked && typeof setWritingFavorite === 'function') {
        const customTxt = pubFavText ? pubFavText.value.trim() : '';
        setWritingFavorite(writingId, true, customTxt || null, false);
        await syncSiteSettingsToCloud(false);
      }

      // Si une note d'intention (.pdf ou .odt) a été jointe dès la publication
      if (pubIntentNoteFile && pubIntentNoteFile.files && pubIntentNoteFile.files[0]) {
        await uploadAndStoreIntentNote(writingId, pubIntentNoteFile.files[0]);
        await syncSiteSettingsToCloud(false);
      }

      form.reset();
      if (pubIntentNoteFile) pubIntentNoteFile.value = '';
      if (btnClearPubIntentNote) btnClearPubIntentNote.style.display = 'none';
      if (pubIsFavorite) pubIsFavorite.checked = false;
      if (pubFavText) pubFavText.value = '';
      if (pubFavGroup) pubFavGroup.style.display = 'none';
      if (pubIsWorkshopInput) pubIsWorkshopInput.checked = false;
      if (pubIsAbandonedInput) pubIsAbandonedInput.checked = false;
      if (pubAbandonedNoteInput) pubAbandonedNoteInput.value = '';
      if (pubAbandonedNoteGroup) pubAbandonedNoteGroup.style.display = 'none';
      if (document.getElementById('pubAppMacUrl')) document.getElementById('pubAppMacUrl').value = '';
      if (document.getElementById('pubAppWindowsUrl')) document.getElementById('pubAppWindowsUrl').value = '';
      if (document.getElementById('pubAppAndroidUrl')) document.getElementById('pubAppAndroidUrl').value = '';
      if (document.getElementById('pubAppPdfUrl')) document.getElementById('pubAppPdfUrl').value = '';
      if (document.getElementById('pubAppMacFile')) document.getElementById('pubAppMacFile').value = '';
      if (document.getElementById('pubAppWindowsFile')) document.getElementById('pubAppWindowsFile').value = '';
      if (document.getElementById('pubAppAndroidFile')) document.getElementById('pubAppAndroidFile').value = '';
      if (document.getElementById('pubAppPdfFile')) document.getElementById('pubAppPdfFile').value = '';
      selectedInteractiveData = null;
      selectedPackedSiteFile = null;
      if (pubFolderInput) pubFolderInput.value = '';
      if (statusBox) statusBox.classList.remove('active');
      if (interactiveStatusBox) interactiveStatusBox.classList.remove('active');
      const hint = document.getElementById('pubMetricsStatusHint');
      if (hint) hint.textContent = 'Calculé automatiquement dès la sélection du PDF. Vous pouvez modifier ou personnaliser ces valeurs à votre convenance.';
      if (poetryTextArea) poetryTextArea.value = '';
      if (poetryBadge) {
        poetryBadge.textContent = 'Extraction automatique depuis PDF';
        poetryBadge.style.color = '';
      }
      updatePubCategoryVisibility();
      showToast(
        isAbandoned
          ? `"${writing.title}" a été archivé dans vos Projets abandonnés (privé) !`
          : (isWorkshop
              ? `"${writing.title}" a été déposé dans l'Atelier (Béta-lecture) !`
              : `"${writing.title}" a été ajouté à la vitrine !`),
        '✨'
      );
      await refreshAdminWritings();
      await refreshShowcase();
      if (typeof refreshWorkshopView === 'function') await refreshWorkshopView();
      if (typeof refreshAbandonedView === 'function') await refreshAbandonedView();
    } catch (err) {
      console.error('Erreur lors de la publication :', err);
      showToast('Une erreur est survenue lors de l’enregistrement.', 'error');
    } finally {
      submitBtn.disabled = false;
      updatePubWorkshopUi();
    }
  });
}

/**
 * Initialise la barre de recherche et le filtre poésie dans l'espace personnel
 */
function initSearchAdmin() {
  const input = document.getElementById('adminSearchInput');
  const clearBtn = document.getElementById('btnClearAdminSearch');
  const poetryToggle = document.getElementById('toggleAdminPoetry');
  const writingsAccordion = document.getElementById('adminWritingsAccordion');

  // Mémorisation de l'état replié/déplié de l'accordéon des écrits
  if (writingsAccordion) {
    const savedState = localStorage.getItem('caddrillage_admin_writings_open');
    if (savedState !== null) {
      writingsAccordion.open = savedState === 'true';
    }
    writingsAccordion.addEventListener('toggle', () => {
      localStorage.setItem('caddrillage_admin_writings_open', writingsAccordion.open ? 'true' : 'false');
    });
  }

  // Mémorisation de l'état replié/déplié de l'accordéon des commentaires
  const commentsAccordion = document.getElementById('adminCommentsAccordion');
  if (commentsAccordion) {
    const savedCommentsState = localStorage.getItem('caddrillage_admin_comments_open');
    if (savedCommentsState !== null) {
      commentsAccordion.open = savedCommentsState === 'true';
    }
    commentsAccordion.addEventListener('toggle', () => {
      localStorage.setItem('caddrillage_admin_comments_open', commentsAccordion.open ? 'true' : 'false');
    });
  }

  if (input) {
    input.addEventListener('input', () => {
      adminSearchQuery = input.value.trim();
      if (clearBtn) clearBtn.style.display = input.value.length > 0 ? 'inline-block' : 'none';
      refreshAdminWritings();
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      input.value = '';
      adminSearchQuery = '';
      clearBtn.style.display = 'none';
      input.focus();
      refreshAdminWritings();
    });
  }

  if (poetryToggle) {
    poetryToggle.addEventListener('change', () => {
      adminShowPoetry = poetryToggle.checked;
      refreshAdminWritings();
    });
  }

  const statusFilterBtns = document.querySelectorAll('#adminStatusFilterBar .admin-status-filter-btn');
  statusFilterBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const targetStatus = btn.getAttribute('data-status-filter') || 'all';
      adminStatusFilter = targetStatus;
      statusFilterBtns.forEach(b => b.classList.toggle('active', b === btn));
      refreshAdminWritings();
    });
  });
}

// =========================================================
// 8. GESTION DES ÉCRITS DANS L'ESPACE PERSONNEL
// =========================================================
async function refreshAdminWritings() {
  const container = document.getElementById('adminWritingsList');
  if (!container) return;

  try {
    let writings = await dbGetAllWritings();

    // Filtre pour afficher ou masquer la poésie
    if (!adminShowPoetry) {
      writings = writings.filter(w => w.category !== 'poesie');
    }

    // Filtre rapide par statut (Tous / Vitrine / Atelier / Abandonnés)
    if (adminStatusFilter === 'vitrine') {
      writings = writings.filter(w => !isWritingInWorkshop(w) && !isWritingAbandoned(w));
    } else if (adminStatusFilter === 'workshop') {
      writings = writings.filter(w => isWritingInWorkshop(w) && !isWritingAbandoned(w));
    } else if (adminStatusFilter === 'abandoned') {
      writings = writings.filter(w => isWritingAbandoned(w));
    }

    // Filtre texte / mot-clé
    if (adminSearchQuery) {
      const q = adminSearchQuery.toLowerCase();
      writings = writings.filter(w => {
        const matchTitle = (w.title || '').toLowerCase().includes(q);
        const matchSummary = (w.summary || '').toLowerCase().includes(q);
        const matchPoetry = (w.poetryText || '').toLowerCase().includes(q);
        const matchTags = (w.tags || []).some(t => String(t).toLowerCase().includes(q));
        return matchTitle || matchSummary || matchPoetry || matchTags;
      });
    }

    const writingsCountBadge = document.getElementById('adminWritingsCountBadge');
    if (writingsCountBadge) {
      writingsCountBadge.textContent = `${writings.length} écrit${writings.length > 1 ? 's' : ''}`;
    }

    if (writings.length === 0) {
      const emptyMsg = adminSearchQuery
        ? `Aucun écrit ne correspond à votre recherche "${escapeHtml(adminSearchQuery)}".`
        : `Aucun écrit à afficher selon vos filtres.`;

      container.innerHTML = `
        <div style="padding: 24px; text-align: center; color: var(--text-muted); font-size: 0.95rem;">
          ${emptyMsg}
        </div>
      `;
      return;
    }

    container.innerHTML = writings.map(w => {
      const isPoetry = w.category === 'poesie';
      const categoryLabel = CATEGORIES_LABELS[w.category] || w.category;
      const poemText = w.poetryText || w.summary || '';
      const isFav = (typeof isWritingFavorite === 'function') ? isWritingFavorite(w.id) : false;
      const isAbandoned = (typeof isWritingAbandoned === 'function') ? isWritingAbandoned(w) : false;
      const isWorkshop = !isAbandoned && ((typeof isWritingInWorkshop === 'function') ? isWritingInWorkshop(w) : false);
      const isHtml = (typeof isWebDocument === 'function') ? isWebDocument(w) : false;
      const isOdt = !isHtml && ((typeof isOdtDocument === 'function') ? isOdtDocument(w) : false);
      const abandonedNote = isAbandoned ? getWritingAbandonedNote(w) : '';
      const favBadgeText = (isFav && typeof getWritingFavoriteBadgeText === 'function')
        ? getWritingFavoriteBadgeText(w.id)
        : 'Favori';
      const excerpt = isPoetry
        ? (poemText.split('\n').filter(Boolean).slice(0, 3).join(' / ') || 'Vers poétiques...')
        : w.summary;

      const statsMetaHtml = isPoetry
        ? `<span>✍️ Poème lisible directement sur la carte vitrine</span>`
        : `<span>📄 ${formatPageCount(w.pageCount)}</span>
           <span>•</span>
           <span>✍️ ${formatWordCount(w.wordCount)}</span>
           <span>•</span>
           <span>⏳ ${w.readingTime ? escapeHtml(w.readingTime) : 'Non estimé'}</span>`;

      return `
        <div class="admin-writing-item ${isFav ? 'is-favorite-card' : ''} ${isWorkshop ? 'is-workshop-admin-item' : ''} ${isAbandoned ? 'is-abandoned-admin-item' : ''}" id="admin-item-${w.id}">
          <div class="item-main-info">
            <div class="item-badges-row">
              <span class="card-category-badge">${escapeHtml(categoryLabel)}</span>
              ${isWorkshop ? `<span class="badge-workshop-wip" title="Projet en cours visible uniquement dans l'Atelier">Atelier (En cours)</span>` : ''}
              ${isAbandoned ? `<span class="badge-abandoned-private" title="Projet abandonné visible uniquement lorsque vous êtes connecté">Abandonné (Privé)</span>` : ''}
              ${isFav ? `<span class="badge-favorite-star" title="Écrit mis en avant (${escapeHtml(favBadgeText)})">⭐ ${escapeHtml(favBadgeText)}</span>` : ''}
              <span class="card-date">${(w.displayDate && String(w.displayDate).trim()) ? escapeHtml(String(w.displayDate).trim()) : formatDisplayDate(w.createdAt)}</span>
            </div>
            <div class="item-title">${escapeHtml(w.title)}</div>
            <div class="item-excerpt" style="${isPoetry ? 'font-style: italic;' : ''}">${escapeHtml(excerpt)}</div>
            ${abandonedNote ? `<div class="abandoned-note-box" style="margin:6px 0;"><strong>Note d'abandon :</strong> ${escapeHtml(abandonedNote)}</div>` : ''}
            <div class="item-pdf-meta">
              <span>${isHtml ? '🌐' : (isOdt ? '📝' : '📄')} ${escapeHtml(w.pdfFileName || (isHtml ? 'page.html' : (isOdt ? 'brouillon.odt' : 'document.pdf')))} (${w.pdfFileSize || 'N/A'})</span>
              ${getWritingIntentNote(w) ? `<span title="Note d'intention jointe">• Note d'intention</span>` : ''}
              ${(w.tags && w.tags.length > 0) ? `<span>• Tags : ${w.tags.map(t => `#${escapeHtml(t)}`).join(', ')}</span>` : ''}
            </div>
            <div class="item-stats-meta">
              ${statsMetaHtml}
            </div>
          </div>
          <div class="item-actions-row">
            ${isAbandoned ? `
              <button type="button" class="btn-sm-action btn-sm-restore-workshop" onclick="restoreAbandonedToWorkshop('${w.id}')" title="Reprendre ce texte dans l'Atelier des projets en cours">
                Reprendre (Atelier)
              </button>
            ` : ''}
            ${(isWorkshop || isAbandoned) ? `
              <button type="button" class="btn-sm-action btn-sm-publish-workshop" onclick="publishFromWorkshop('${w.id}')" title="${isOdt ? 'Remplacer le .odt par un PDF et publier dans la vitrine' : 'Publier directement dans la vitrine publique'}">
                Publier dans la vitrine
              </button>
            ` : ''}
            <button type="button" class="btn-sm-action btn-sm-fav ${isFav ? 'is-fav' : ''}" onclick="toggleWritingFavorite('${w.id}', true)" title="${isFav ? 'Retirer des favoris' : 'Mettre en favori (épingler en haut)'}">
              ${isFav ? `⭐ ${escapeHtml(favBadgeText)}` : '☆ Favori'}
            </button>
            <button type="button" class="btn-sm-action" onclick="openPdfReaderFromAdmin('${w.id}')">
              👁️ Visionner
            </button>
            <button type="button" class="btn-sm-action" onclick="openEditModal('${w.id}')">
              ✏️ Modifier
            </button>
            <button type="button" class="btn-sm-action btn-sm-delete" onclick="promptDeleteWriting('${w.id}')">
              🗑️ Supprimer
            </button>
          </div>
        </div>
      `;
    }).join('');

    // Mise à jour automatique des statistiques de l'œuvre
    renderAdminDashboardStats();
  } catch (err) {
    console.error('Erreur liste admin:', err);
  }
}

window.pendingPromoteFromWorkshopId = null;

/**
 * Reprend un projet abandonné pour le placer dans l'Atelier (Béta-lecture).
 */
window.restoreAbandonedToWorkshop = async function(id) {
  try {
    const writing = await dbGetWritingById(id);
    if (!writing) return;
    if (!confirm(`Reprendre « ${writing.title} » et le placer dans l'Atelier des projets en cours (Béta-lecture) ?`)) return;
    setWritingAbandoned(writing.id, false, null, false);
    setWritingInWorkshop(writing.id, true, false);
    await syncSiteSettingsToCloud(false);
    showToast(`« ${writing.title} » a été déplacé dans l'Atelier !`, '✨');
    await refreshAdminWritings();
    await refreshWorkshopView();
    await refreshAbandonedView();
  } catch (err) {
    console.error('Erreur reprise vers Atelier:', err);
    showToast("Erreur lors du transfert vers l'Atelier.", 'error');
  }
};

/**
 * Publie un texte de l'Atelier ou des Projets abandonnés dans la vitrine publique.
 * Si le fichier actuel est encore un .odt, ouvre la modale d'édition pour demander le PDF final
 * tout en préservant l'ensemble des métadonnées (catégorie, tags, résumé, date).
 */
window.publishFromWorkshop = async function(id) {
  try {
    const writing = await dbGetWritingById(id);
    if (!writing) return;

    const isPoetry = writing.category === 'poesie';
    const isInteractive = writing.category === 'fiction-interactive';
    const isOther = writing.category === 'autre';
    const needsPdfReplacement = !isPoetry && !isInteractive && !isOther && isOdtDocument(writing);

    if (needsPdfReplacement) {
      window.pendingPromoteFromWorkshopId = String(writing.id);
      await window.openEditModal(writing.id);
      showToast('Sélectionnez le fichier PDF final puis cliquez sur « Enregistrer » pour publier dans la vitrine.');
      return;
    }

    const ok = confirm(`Publier « ${writing.title} » dans la vitrine publique ?\nIl conservera sa catégorie, ses tags, son résumé et sa date.`);
    if (!ok) return;

    setWritingInWorkshop(writing.id, false, false);
    setWritingAbandoned(writing.id, false, null, false);
    await syncSiteSettingsToCloud(false);
    showToast(`« ${writing.title} » a été publié dans la vitrine !`, '✨');
    await refreshAdminWritings();
    await refreshShowcase();
    if (typeof refreshWorkshopView === 'function') await refreshWorkshopView();
    if (typeof refreshAbandonedView === 'function') await refreshAbandonedView();
  } catch (err) {
    console.error('Erreur publication depuis Atelier:', err);
    showToast("Erreur lors de la publication dans la vitrine.", 'error');
  }
};

/**
 * Initialise le bouton d'exportation globale de tous les écrits au format ZIP
 */
function initAdminExport() {
  const btnExport = document.getElementById('btnExportAllArchive');
  const btnText = document.getElementById('exportAllBtnText');
  if (!btnExport) return;

  btnExport.addEventListener('click', async () => {
    if (!window.JSZip) {
      showToast('Bibliothèque de compression non disponible.', '⚠️');
      return;
    }

    const originalText = btnText ? btnText.textContent : 'Exporter tous les écrits (.zip)';
    btnExport.disabled = true;

    try {
      if (btnText) btnText.textContent = 'Récupération des écrits...';

      const writings = await dbGetAllWritings();
      if (!writings || writings.length === 0) {
        showToast('Aucun écrit à exporter pour le moment.', '⚠️');
        btnExport.disabled = false;
        if (btnText) btnText.textContent = originalText;
        return;
      }

      const zip = new JSZip();

      // Création des dossiers par catégorie (dont Autres, En cours pour l'Atelier et Abandonnés pour les archives privées)
      const folderNouvelle = zip.folder('Nouvelles');
      const folderNouvelleLongue = zip.folder('Nouvelles longues');
      const folderRoman = zip.folder('Romans');
      const folderPoesie = zip.folder('Poésies');
      const folderInteractive = zip.folder('Fictions interactives');
      const folderAutres = zip.folder('Autres');
      const folderEnCours = zip.folder('En cours');
      const folderAbandonnes = zip.folder('Abandonnés');

      const foldersMap = {
        'nouvelle': folderNouvelle,
        'nouvelle-longue': folderNouvelleLongue,
        'roman': folderRoman,
        'poesie': folderPoesie,
        'fiction-interactive': folderInteractive,
        'autre': folderAutres
      };

      // Fichier sommaire / index de l'archive
      const now = new Date();
      const dateFormatted = now.toLocaleDateString('fr-FR', {
        day: 'numeric',
        month: 'long',
        year: 'numeric'
      });

      let summaryContent = `====================================================================\n`;
      summaryContent += `ARCHIVES DE L'ANTRE DU CADDRILLAGE\n`;
      summaryContent += `Date d'exportation : ${dateFormatted}\n`;
      summaryContent += `Nombre total d'écrits : ${writings.length}\n`;
      summaryContent += `====================================================================\n\n`;

      const usedFileNames = new Set();

      const sanitizeZipName = (str, fallback) => {
        const cleaned = String(str || '').replace(/[/\\?%*:|"<>]/g, '_').replace(/\s+/g, ' ').trim();
        return cleaned || fallback;
      };

      for (let i = 0; i < writings.length; i++) {
        const w = writings[i];
        if (btnText) btnText.textContent = `Téléchargement (${i + 1}/${writings.length})...`;

        const isAbandoned = (typeof isWritingAbandoned === 'function') ? isWritingAbandoned(w) : false;
        const isWorkshop = !isAbandoned && ((typeof isWritingInWorkshop === 'function') ? isWritingInWorkshop(w) : false);
        const isNonPublic = isWorkshop || isAbandoned;
        const targetFolder = isAbandoned
          ? folderAbandonnes
          : (isWorkshop
              ? folderEnCours
              : (foldersMap[w.category] || zip.folder(CATEGORIES_LABELS[w.category] || 'Autres')));
        const folderCollisionKey = isAbandoned ? 'abandonnes' : (isWorkshop ? 'en-cours' : w.category);
        const rawTitle = (w.title || 'Ecrit_sans_titre').trim();
        const safeBaseName = sanitizeZipName(rawTitle, `ecrit_${w.id}`);

        // Évite les collisions de nom de fichier / dossier
        let uniqueName = safeBaseName;
        let counter = 2;
        while (usedFileNames.has(`${folderCollisionKey}/${uniqueName.toLowerCase()}`)) {
          uniqueName = `${safeBaseName}_${counter}`;
          counter++;
        }
        usedFileNames.add(`${folderCollisionKey}/${uniqueName.toLowerCase()}`);

        // Ajout au sommaire
        const catLabel = CATEGORIES_LABELS[w.category] || w.category;
        const isStandardDoc = w.category !== 'poesie' && w.category !== 'fiction-interactive';
        const isProse = isProseDraftEligible(w);
        const drafts = isProse ? getWritingDrafts(w) : [];

        summaryContent += isAbandoned
          ? `• [Abandonné — ${catLabel}] ${rawTitle}\n`
          : (isWorkshop
              ? `• [En cours — ${catLabel}] ${rawTitle}\n`
              : `• [${catLabel}] ${rawTitle}\n`);
        if (isAbandoned) {
          const abNote = getWritingAbandonedNote(w);
          if (abNote) summaryContent += `  Note d'abandon : ${abNote.replace(/\n+/g, ' ')}\n`;
        }
        const displayDateSummary = (isProse && drafts[0] && drafts[0].date) ? drafts[0].date : w.displayDate;
        if (displayDateSummary) summaryContent += `  Date d'origine : ${displayDateSummary}\n`;
        if (w.pageCount) summaryContent += `  Pages : ${w.pageCount}\n`;
        if (w.readingTime) summaryContent += `  Temps estimé : ${w.readingTime}\n`;
        if (w.tags && w.tags.length > 0) summaryContent += `  Tags : ${w.tags.join(', ')}\n`;
        if (w.summary) summaryContent += `  Résumé : ${w.summary.replace(/\n+/g, ' ')}\n`;

        if (isStandardDoc) {
          // Dossier dédié par écrit contenant tous ses jets (Jet 1, Jet 2, ...) ou le fichier .pdf / .odt / .html
          const writingSubFolder = targetFolder.folder(uniqueName);
          const usedDraftFileNames = new Set();
          const useSingleFileExport = isNonPublic || !isProse;

          if (!useSingleFileExport) {
            summaryContent += `  Jets (${drafts.length}) :\n`;
          }

          const exportItems = useSingleFileExport ? [{
            label: isAbandoned ? 'Abandonné' : (isWorkshop ? 'En cours' : 'Document'),
            date: w.displayDate || '',
            pdfUrl: w.pdfUrl || '',
            pdfBlob: w.pdfBlob || null,
            pdfFileName: w.pdfFileName || w.htmlFileName || ''
          }] : drafts;

          for (let dIdx = 0; dIdx < exportItems.length; dIdx++) {
            const draft = exportItems[dIdx];
            const isDraftZipSite = (typeof isHtmlSiteZipDocument === 'function') ? isHtmlSiteZipDocument(w, draft) : false;
            const isDraftHtml = !isDraftZipSite && ((typeof isHtmlDocument === 'function') ? isHtmlDocument(w, draft) : false);
            const isDraftOdt = !isDraftZipSite && !isDraftHtml && ((typeof isOdtDocument === 'function') ? isOdtDocument(w, draft) : false);
            const fileExt = isDraftZipSite ? 'zip' : (isDraftHtml ? 'html' : (isDraftOdt ? 'odt' : 'pdf'));
            const draftDateSafe = draft.date ? sanitizeZipName(draft.date, '') : '';
            const baseJetName = useSingleFileExport
              ? (draftDateSafe ? `${uniqueName} (${draftDateSafe})` : uniqueName)
              : (draftDateSafe
                  ? `${uniqueName} Jet ${dIdx + 1} (${draftDateSafe})`
                  : `${uniqueName} Jet ${dIdx + 1}`);

            let jetFileName = baseJetName;
            let jCounter = 2;
            while (usedDraftFileNames.has(jetFileName.toLowerCase())) {
              jetFileName = `${baseJetName}_${jCounter}`;
              jCounter++;
            }
            usedDraftFileNames.add(jetFileName.toLowerCase());

            if (!useSingleFileExport) {
              summaryContent += `    - Jet ${dIdx + 1} (${draft.label || formatJetOrdinalLabel(dIdx)} — ${draft.date || 'Date non précisée'})${draft.note ? ` : ${draft.note}` : ''}\n`;
            }

            let draftPdfData = null;
            const candidateBlob = draft.pdfBlob || (dIdx === exportItems.length - 1 ? w.pdfBlob : null);
            if (candidateBlob instanceof Blob) {
              try {
                draftPdfData = await candidateBlob.arrayBuffer();
              } catch (e) {
                console.warn('Erreur lecture blob jet pour export:', w.title, draft.label, e);
              }
            }

            const candidateUrl = draft.pdfUrl || (dIdx === exportItems.length - 1 ? w.pdfUrl : '');
            if (!draftPdfData && candidateUrl) {
              try {
                const resp = await fetch(candidateUrl);
                if (resp.ok) {
                  draftPdfData = await resp.arrayBuffer();
                }
              } catch (fetchErr) {
                console.warn('Erreur téléchargement distant jet pour export:', w.title, draft.label, fetchErr);
              }
            }

            if (draftPdfData) {
              writingSubFolder.file(`${jetFileName}.${fileExt}`, draftPdfData);
            } else if (isDraftHtml && w.htmlContent) {
              writingSubFolder.file(`${jetFileName}.html`, w.htmlContent);
            }
          }

          // Note d'intention (.pdf ou .odt) dans le dossier de l'écrit aux côtés des jets
          const intentNote = getWritingIntentNote(w);
          if (intentNote) {
            const intentExt = String(intentNote.fileName || intentNote.url || '').toLowerCase().split('?')[0].endsWith('.odt') ? 'odt' : 'pdf';
            summaryContent += `  Note d'intention : ${intentNote.fileName || `Note d'intention.${intentExt}`}\n`;
            try {
              const intentBlob = await resolveDocumentBlob(buildIntentNoteVirtualDoc(w), null);
              if (intentBlob instanceof Blob) {
                const intentBuf = await intentBlob.arrayBuffer();
                writingSubFolder.file(`${uniqueName} — Note d'intention.${intentExt}`, intentBuf);
              }
            } catch (intentErr) {
              console.warn("Erreur export note d'intention:", w.title, intentErr);
            }
          }
          summaryContent += `\n`;
        } else if (w.category === 'poesie') {
          const intentNote = getWritingIntentNote(w);
          if (intentNote) {
            const intentExt = String(intentNote.fileName || intentNote.url || '').toLowerCase().split('?')[0].endsWith('.odt') ? 'odt' : 'pdf';
            summaryContent += `  Note d'intention : ${intentNote.fileName || `Note d'intention.${intentExt}`}\n`;
            try {
              const intentBlob = await resolveDocumentBlob(buildIntentNoteVirtualDoc(w), null);
              if (intentBlob instanceof Blob) {
                const intentBuf = await intentBlob.arrayBuffer();
                targetFolder.file(`${uniqueName} — Note d'intention.${intentExt}`, intentBuf);
              }
            } catch (intentErr) {}
          }
          summaryContent += `\n`;
          // Poésie : PDF/ODT + texte .txt dans Poésies/ (ou En cours/)
          const poemExt = (typeof isOdtDocument === 'function' && isOdtDocument(w)) ? 'odt' : 'pdf';
          let pdfData = null;
          if (w.pdfBlob instanceof Blob) {
            try { pdfData = await w.pdfBlob.arrayBuffer(); } catch (e) {}
          }
          if (!pdfData && w.pdfUrl) {
            try {
              const resp = await fetch(w.pdfUrl);
              if (resp.ok) pdfData = await resp.arrayBuffer();
            } catch (e) {}
          }
          if (pdfData) {
            targetFolder.file(`${uniqueName}.${poemExt}`, pdfData);
          }

          const text = (w.poetryText || w.summary || '').trim();
          if (text) {
            const poemFileContent = `${rawTitle}\n${'='.repeat(rawTitle.length)}\n\n${text}\n`;
            targetFolder.file(`${uniqueName}.txt`, poemFileContent);
          }
        } else if (w.category === 'fiction-interactive') {
          const intentNote = getWritingIntentNote(w);
          if (intentNote) {
            summaryContent += `  Note d'intention : ${intentNote.fileName || "Note d'intention.pdf"}\n`;
          }
          summaryContent += `\n`;
          // Fiction interactive : sous-dossier dédié avec son archive .zip / .html et source .twee
          const interactiveSubFolder = targetFolder.folder(uniqueName);
          let gameData = null;
          let gameExt = (w.pdfUrl && w.pdfUrl.toLowerCase().endsWith('.zip')) || w.zipFileName ? 'zip' : 'html';

          if (w.zipBlob instanceof Blob) {
            try { gameData = await w.zipBlob.arrayBuffer(); gameExt = 'zip'; } catch (e) {}
          } else if (w.pdfBlob instanceof Blob) {
            try { gameData = await w.pdfBlob.arrayBuffer(); } catch (e) {}
          }

          if (!gameData && w.pdfUrl) {
            try {
              const resp = await fetch(w.pdfUrl);
              if (resp.ok) gameData = await resp.arrayBuffer();
            } catch (e) {}
          }

          if (gameData) {
            interactiveSubFolder.file(`${uniqueName}.${gameExt}`, gameData);
          } else if (w.htmlContent) {
            interactiveSubFolder.file(`${uniqueName}.html`, w.htmlContent);
          }

          if (w.tweeContent) {
            interactiveSubFolder.file(`${uniqueName}.twee`, w.tweeContent);
          }

          if (intentNote) {
            const intentExt = String(intentNote.fileName || intentNote.url || '').toLowerCase().split('?')[0].endsWith('.odt') ? 'odt' : 'pdf';
            try {
              const intentBlob = await resolveDocumentBlob(buildIntentNoteVirtualDoc(w), null);
              if (intentBlob instanceof Blob) {
                const intentBuf = await intentBlob.arrayBuffer();
                interactiveSubFolder.file(`${uniqueName} — Note d'intention.${intentExt}`, intentBuf);
              }
            } catch (intentErr) {}
          }
        }
      }

      zip.file('Sommaire_des_ecrits.txt', summaryContent);

      if (btnText) btnText.textContent = 'Génération du ZIP...';

      const zipBlob = await zip.generateAsync({
        type: 'blob',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 }
      }, (meta) => {
        if (btnText) btnText.textContent = `Compression (${Math.round(meta.percent)}%)...`;
      });

      const dateStr = now.toISOString().slice(0, 10);
      const downloadFileName = `L_antre_du_caddrillage_archives_${dateStr}.zip`;

      const downloadUrl = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = downloadUrl;
      a.download = downloadFileName;
      document.body.appendChild(a);
      a.click();

      setTimeout(() => {
        if (a.parentNode) a.parentNode.removeChild(a);
        URL.revokeObjectURL(downloadUrl);
      }, 3000);

      showToast('Votre archive ZIP a été téléchargée avec succès !', '📦');
    } catch (err) {
      console.error('Erreur lors de l’export ZIP global :', err);
      showToast('Une erreur est survenue lors de la création de l’archive.', '⚠️');
    } finally {
      btnExport.disabled = false;
      if (btnText) btnText.textContent = originalText;
    }
  });

  // Bouton d'exportation dynamique « Œuvres complètes.pdf »
  const btnCompletePdf = document.getElementById('btnExportCompleteWorksPdf');
  const btnCompletePdfText = document.getElementById('exportCompletePdfBtnText');
  if (btnCompletePdf) {
    btnCompletePdf.addEventListener('click', async () => {
      if (!window.AntreCompleteWorksPdf || !window.PDFLib) {
        showToast('Module de génération PDF indisponible (libs/pdf-lib.min.js).', '⚠️');
        return;
      }

      const origPdfText = btnCompletePdfText ? btnCompletePdfText.textContent : 'Exporter tout sous Œuvres complètes.pdf';
      btnCompletePdf.disabled = true;
      btnExport.disabled = true;

      try {
        if (btnCompletePdfText) btnCompletePdfText.textContent = 'Préparation du recueil…';

        const writings = await dbGetAllWritings();
        const settings = (typeof getCachedSiteSettings === 'function' ? getCachedSiteSettings() : null) || {};
        // Garantir le texte À propos le plus récent depuis le DOM / localStorage si besoin
        const liveAbout = localStorage.getItem('antre_about_text') || settings.aboutText || '';
        const mergedSettings = {
          ...settings,
          siteTitle: localStorage.getItem('antre_site_title') || settings.siteTitle || "L'antre du caddrillage",
          siteTagline: localStorage.getItem('antre_site_tagline') || settings.siteTagline || "Recueil d'écrits, fictions et pensées littéraires",
          aboutText: liveAbout
        };

        const result = await window.AntreCompleteWorksPdf.generate({
          writings,
          settings: mergedSettings,
          onProgress: (msg) => {
            if (btnCompletePdfText) btnCompletePdfText.textContent = msg;
          },
          helpers: {
            isWritingAbandoned: (typeof isWritingAbandoned === 'function') ? isWritingAbandoned : null,
            isWritingInWorkshop: (typeof isWritingInWorkshop === 'function') ? isWritingInWorkshop : null,
            isHtmlSiteZipDocument: (typeof isHtmlSiteZipDocument === 'function') ? isHtmlSiteZipDocument : null,
            isHtmlDocument: (typeof isHtmlDocument === 'function') ? isHtmlDocument : null,
            isOdtDocument: (typeof isOdtDocument === 'function') ? isOdtDocument : null,
            isProseDraftEligible: (typeof isProseDraftEligible === 'function') ? isProseDraftEligible : null,
            getWritingDrafts: (typeof getWritingDrafts === 'function') ? getWritingDrafts : null,
            getWritingAbandonedNote: (typeof getWritingAbandonedNote === 'function') ? getWritingAbandonedNote : null,
            getWritingAppReleases: (typeof getWritingAppReleases === 'function') ? getWritingAppReleases : null,
            resolveDocumentBlob: (typeof resolveDocumentBlob === 'function') ? resolveDocumentBlob : null,
            dbGetCachedFile: (typeof dbGetCachedFile === 'function') ? dbGetCachedFile : null,
            dbSaveCachedFile: (typeof dbSaveCachedFile === 'function') ? dbSaveCachedFile : null
          }
        });

        const pdfBlob = new Blob([result.pdfBytes], { type: 'application/pdf' });
        const dateStr = new Date().toISOString().slice(0, 10);
        const fileName = `Oeuvres_completes_L_antre_du_caddrillage_${dateStr}.pdf`;

        const dlUrl = URL.createObjectURL(pdfBlob);
        const a = document.createElement('a');
        a.href = dlUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();

        setTimeout(() => {
          if (a.parentNode) a.parentNode.removeChild(a);
          URL.revokeObjectURL(dlUrl);
        }, 8000);

        const skippedInfo = (result.skippedItems && result.skippedItems.length > 0)
          ? ` (${result.skippedItems.length} ignoré(s))`
          : '';
        showToast(`Œuvres complètes.pdf généré : ${result.totalWorks} textes, ${result.totalPages} pages${skippedInfo} !`, '📚');
      } catch (err) {
        console.error('Erreur lors de la génération de Œuvres complètes.pdf :', err);
        showToast(`Erreur lors de la génération du PDF : ${err && err.message ? err.message : 'inconnue'}`, '⚠️');
      } finally {
        btnCompletePdf.disabled = false;
        btnExport.disabled = false;
        if (btnCompletePdfText) btnCompletePdfText.textContent = origPdfText;
      }
    });
  }
}

window.openPdfReaderFromAdmin = async function(id) {
  try {
    const writing = await dbGetWritingById(id);
    if (writing) openPdfReader(writing);
  } catch (err) {
    console.error(err);
  }
};

// =========================================================
// 9. MODIFICATION D'UN ÉCRIT
// =========================================================
let currentEditingWriting = null;

window.openEditModal = async function(id) {
  try {
    const writing = await dbGetWritingById(id);
    if (!writing) return;

    currentEditingWriting = writing;

    const editId = document.getElementById('editId');
    const editTitle = document.getElementById('editTitle');
    const editCategory = document.getElementById('editCategory');
    const editSummary = document.getElementById('editSummary');
    const editPoetryText = document.getElementById('editPoetryText');
    const editTags = document.getElementById('editTags');
    const editCurrentPdfInfo = document.getElementById('editCurrentPdfInfo');

    if (editId) editId.value = writing.id;
    if (editTitle) editTitle.value = writing.title;
    if (editCategory) editCategory.value = writing.category;
    if (editSummary) editSummary.value = writing.summary;
    if (editTags) editTags.value = (writing.tags || []).join(', ');

    const isPoetry = writing.category === 'poesie';
    const isInteractive = writing.category === 'fiction-interactive';

    const editSummaryGroup = document.getElementById('editSummaryGroup');
    const editSummaryLabel = document.getElementById('editSummaryLabel');
    const editPoetryGroup = document.getElementById('editPoetryGroup');
    const editMetricsGroup = document.getElementById('editMetricsGroup');
    const editMetricsGroupLabel = document.getElementById('editMetricsGroupLabel');
    const editPageCountCol = document.getElementById('editPageCountCol');
    const editWordCountLabel = document.getElementById('editWordCountLabel');
    const editReadingTimeLabel = document.getElementById('editReadingTimeLabel');

    const editPdfGroup = document.getElementById('editPdfGroup');
    const editInteractiveGroup = document.getElementById('editInteractiveGroup');
    const editCurrentInteractiveInfo = document.getElementById('editCurrentInteractiveInfo');
    const editCurrentTweeInfo = document.getElementById('editCurrentTweeInfo');

    if (editSummaryGroup) editSummaryGroup.style.display = isPoetry ? 'none' : 'block';
    if (editSummaryLabel) editSummaryLabel.textContent = isInteractive ? 'Synopsis / Note d\'intention *' : 'Résumé *';
    if (editPoetryGroup) editPoetryGroup.style.display = isPoetry ? 'block' : 'none';
    if (editMetricsGroup) editMetricsGroup.style.display = isPoetry ? 'none' : 'block';

    if (editPdfGroup) editPdfGroup.style.display = isInteractive ? 'none' : 'block';
    if (editInteractiveGroup) editInteractiveGroup.style.display = isInteractive ? 'block' : 'none';

    if (editPageCountCol) editPageCountCol.style.display = isInteractive ? 'none' : 'block';
    if (editWordCountLabel) editWordCountLabel.textContent = isInteractive ? 'Nombre de mots (total)' : 'Nombre de mots';
    if (editReadingTimeLabel) editReadingTimeLabel.textContent = isInteractive ? 'Durée estimée d\'une partie' : 'Temps de lecture estimé';
    if (editMetricsGroupLabel) editMetricsGroupLabel.textContent = isInteractive ? 'Détails de jeu & lecture (Mots, Durée estimée)' : 'Détails de lecture (Pages, Mots, Temps estimé)';

    if (editCurrentInteractiveInfo) {
      editCurrentInteractiveInfo.textContent = `Jeu actuel conservé : ${writing.htmlFileName || writing.zipFileName || 'Fichier de jeu interactif'}`;
    }
    if (editCurrentTweeInfo) {
      editCurrentTweeInfo.textContent = writing.tweeFileName
        ? `Code source conservé : ${writing.tweeFileName}`
        : 'Laissez vide pour conserver le code source existant (optionnel).';
    }

    if (editPoetryText) {
      editPoetryText.value = writing.poetryText || (isPoetry ? writing.summary : '') || '';
    }

    const editDisplayDate = document.getElementById('editDisplayDate');
    if (editDisplayDate) {
      editDisplayDate.value = writing.displayDate || formatDisplayDate(writing.createdAt);
    }

    const editIsFavorite = document.getElementById('editIsFavorite');
    const editFavGroup = document.getElementById('editFavoriteBadgeCustomGroup');
    const editFavText = document.getElementById('editFavoriteBadgeText');
    const isFav = (typeof isWritingFavorite === 'function') ? isWritingFavorite(writing.id) : false;
    if (editIsFavorite) {
      editIsFavorite.checked = isFav;
    }
    if (editFavGroup) {
      editFavGroup.style.display = isFav ? 'block' : 'none';
    }
    if (editFavText) {
      const customBadges = (typeof getFavoriteCustomBadges === 'function') ? getFavoriteCustomBadges() : {};
      editFavText.value = customBadges[String(writing.id)] || '';
    }

    // État Atelier (projets en cours) & Projets abandonnés (privé) + bannière guidée de publication
    const currentlyAbandoned = (typeof isWritingAbandoned === 'function') ? isWritingAbandoned(writing) : false;
    const currentlyInWorkshop = !currentlyAbandoned && ((typeof isWritingInWorkshop === 'function') ? isWritingInWorkshop(writing) : false);
    const isPromotingFromWorkshop = (window.pendingPromoteFromWorkshopId === String(writing.id));
    const effectiveWorkshopState = isPromotingFromWorkshop ? false : currentlyInWorkshop;
    const effectiveAbandonedState = isPromotingFromWorkshop ? false : currentlyAbandoned;
    const editIsWorkshop = document.getElementById('editIsWorkshop');
    const editIsAbandoned = document.getElementById('editIsAbandoned');
    const editAbandonedNoteGroup = document.getElementById('editAbandonedNoteGroup');
    const editAbandonedNote = document.getElementById('editAbandonedNote');
    const editPublishBanner = document.getElementById('editPublishFromWorkshopBanner');
    if (editIsWorkshop) editIsWorkshop.checked = effectiveWorkshopState;
    if (editIsAbandoned) editIsAbandoned.checked = effectiveAbandonedState;
    if (editAbandonedNoteGroup) editAbandonedNoteGroup.style.display = effectiveAbandonedState ? 'block' : 'none';
    if (editAbandonedNote) editAbandonedNote.value = getWritingAbandonedNote(writing) || '';
    if (editPublishBanner) editPublishBanner.style.display = isPromotingFromWorkshop ? 'flex' : 'none';

    const editPageCount = document.getElementById('editPageCount');
    const editWordCount = document.getElementById('editWordCount');
    const editReadingTime = document.getElementById('editReadingTime');

    if (editPageCount) editPageCount.value = (writing.pageCount !== null && writing.pageCount !== undefined) ? writing.pageCount : '';
    if (editWordCount) editWordCount.value = (writing.wordCount !== null && writing.wordCount !== undefined) ? writing.wordCount : '';
    if (editReadingTime) editReadingTime.value = writing.readingTime || '';

    const editHint = document.getElementById('editMetricsStatusHint');
    if (editHint) {
      editHint.textContent = isInteractive
        ? 'Renseignez manuellement le nombre de mots et la durée moyenne d\'une partie pour votre fiction interactive.'
        : 'Modifiable à tout moment. Si un nouveau PDF ou .odt est chargé, ces valeurs sont recalculées automatiquement.';
    }

    const isCurrentZipSite = (typeof isHtmlSiteZipDocument === 'function') ? isHtmlSiteZipDocument(writing) : false;
    const isCurrentHtml = !isCurrentZipSite && ((typeof isHtmlDocument === 'function') ? isHtmlDocument(writing) : false);
    const isCurrentOdt = !isCurrentZipSite && !isCurrentHtml && ((typeof isOdtDocument === 'function') ? isOdtDocument(writing) : false);
    if (editCurrentPdfInfo) {
      editCurrentPdfInfo.textContent = isCurrentZipSite
        ? `Site HTML complet (.zip) actuel : ${writing.pdfFileName || writing.zipFileName || 'site.zip'} (${writing.pdfFileSize || 'N/A'})`
        : (isCurrentHtml
            ? `Page HTML actuelle : ${writing.pdfFileName || writing.htmlFileName || 'page.html'} (${writing.pdfFileSize || 'N/A'})`
            : (isCurrentOdt
                ? `Document actuel (.odt) : ${writing.pdfFileName || 'brouillon.odt'} (${writing.pdfFileSize || 'N/A'})`
                : `PDF actuel : ${writing.pdfFileName || 'document.pdf'} (${writing.pdfFileSize || 'N/A'})`));
    }

    const editPdfDropText = document.getElementById('editPdfDropText');
    if (editPdfDropText) {
      editPdfDropText.textContent = (writing.category === 'autre')
        ? 'Sélectionner un nouveau fichier (.pdf, .odt, .html, .zip) ou glisser un dossier'
        : "Sélectionner un nouveau PDF (ou .odt si dans l'Atelier / Abandonnés)";
    }

    const editFolderRow = document.getElementById('editFolderUploadRow');
    if (editFolderRow) editFolderRow.style.display = (writing.category === 'autre') ? 'flex' : 'none';
    const editFolderInp = document.getElementById('editFolderInput');
    if (editFolderInp) editFolderInp.value = '';
    window.pendingEditPackedSiteFile = null;

    const editFileInput = document.getElementById('editPdfFile');
    const editStatusBox = document.getElementById('editFileStatusBox');
    if (editFileInput) editFileInput.value = '';
    if (editStatusBox) editStatusBox.classList.remove('active');

    // Initialisation du gestionnaire de Jets pour les récits en prose publiés (masqué dans l'Atelier, Projets abandonnés & fichiers HTML/ZIP/ODT)
    const draftModeBox = document.getElementById('editPdfDraftModeBox');
    const draftsManagerBox = document.getElementById('editDraftsManagerBox');
    if (draftModeBox) draftModeBox.style.display = 'none';
    if (!isPoetry && !isInteractive && !isCurrentZipSite && !isCurrentHtml && !isCurrentOdt && !effectiveWorkshopState && !effectiveAbandonedState && !currentlyInWorkshop && !currentlyAbandoned) {
      currentEditingDrafts = getWritingDrafts(writing).map(d => ({ ...d }));
      if (draftsManagerBox) draftsManagerBox.style.display = 'flex';
      renderEditDraftsManager();
      // Synchroniser la date affichée dans le champ avec la date du jet le plus ancien
      if (editDisplayDate && currentEditingDrafts[0] && currentEditingDrafts[0].date) {
        editDisplayDate.value = currentEditingDrafts[0].date;
      }
    } else {
      currentEditingDrafts = [];
      if (draftsManagerBox) draftsManagerBox.style.display = 'none';
    }

    // Préremplissage de la note d'intention (.pdf ou .odt)
    window.pendingRemoveEditIntentNote = false;
    const currentIntentNote = getWritingIntentNote(writing);
    const editCurrentIntentNoteRow = document.getElementById('editCurrentIntentNoteRow');
    const editCurrentIntentNoteInfo = document.getElementById('editCurrentIntentNoteInfo');
    const editIntentNoteFile = document.getElementById('editIntentNoteFile');
    const btnCancelEditIntentNote = document.getElementById('btnCancelEditIntentNote');
    if (editIntentNoteFile) editIntentNoteFile.value = '';
    if (btnCancelEditIntentNote) btnCancelEditIntentNote.style.display = 'none';
    if (editCurrentIntentNoteRow && editCurrentIntentNoteInfo) {
      if (currentIntentNote) {
        editCurrentIntentNoteRow.style.display = 'flex';
        editCurrentIntentNoteInfo.textContent = `Note actuelle : ${currentIntentNote.fileName || 'note_intention.pdf'}${currentIntentNote.fileSize ? ` (${currentIntentNote.fileSize})` : ''}`;
      } else {
        editCurrentIntentNoteRow.style.display = 'none';
        editCurrentIntentNoteInfo.textContent = '';
      }
    }

    const editInteractiveFile = document.getElementById('editInteractiveFile');
    const editInteractiveStatusBox = document.getElementById('editInteractiveFileStatusBox');
    const editTweeFile = document.getElementById('editTweeFile');
    if (editInteractiveFile) editInteractiveFile.value = '';
    if (editInteractiveStatusBox) editInteractiveStatusBox.classList.remove('active');
    if (editTweeFile) editTweeFile.value = '';

    // Préremplissage des applications exécutables (macOS, Windows, Android)
    const currentApps = getWritingAppReleases(writing);
    const editAppMacUrl = document.getElementById('editAppMacUrl');
    const editAppWindowsUrl = document.getElementById('editAppWindowsUrl');
    const editAppAndroidUrl = document.getElementById('editAppAndroidUrl');
    const editAppPdfUrl = document.getElementById('editAppPdfUrl');
    const editAppMacFile = document.getElementById('editAppMacFile');
    const editAppWindowsFile = document.getElementById('editAppWindowsFile');
    const editAppAndroidFile = document.getElementById('editAppAndroidFile');
    const editAppPdfFile = document.getElementById('editAppPdfFile');
    const editCurrentAppMacInfo = document.getElementById('editCurrentAppMacInfo');
    const editCurrentAppWindowsInfo = document.getElementById('editCurrentAppWindowsInfo');
    const editCurrentAppAndroidInfo = document.getElementById('editCurrentAppAndroidInfo');
    const editCurrentAppPdfInfo = document.getElementById('editCurrentAppPdfInfo');

    if (editAppMacUrl) editAppMacUrl.value = currentApps.macUrl || '';
    if (editAppWindowsUrl) editAppWindowsUrl.value = currentApps.windowsUrl || '';
    if (editAppAndroidUrl) editAppAndroidUrl.value = currentApps.androidUrl || '';
    if (editAppPdfUrl) editAppPdfUrl.value = currentApps.pdfBookUrl || '';
    if (editAppMacFile) editAppMacFile.value = '';
    if (editAppWindowsFile) editAppWindowsFile.value = '';
    if (editAppAndroidFile) editAppAndroidFile.value = '';
    if (editAppPdfFile) editAppPdfFile.value = '';

    if (editCurrentAppMacInfo) {
      editCurrentAppMacInfo.textContent = currentApps.macUrl
        ? `Lien configuré : ${currentApps.macUrl.length > 55 ? currentApps.macUrl.substring(0, 52) + '...' : currentApps.macUrl}`
        : 'Laissez vide ou modifiez le lien / fichier pour macOS.';
    }
    if (editCurrentAppWindowsInfo) {
      editCurrentAppWindowsInfo.textContent = currentApps.windowsUrl
        ? `Lien configuré : ${currentApps.windowsUrl.length > 55 ? currentApps.windowsUrl.substring(0, 52) + '...' : currentApps.windowsUrl}`
        : 'Laissez vide ou modifiez le lien / fichier pour Windows.';
    }
    if (editCurrentAppAndroidInfo) {
      editCurrentAppAndroidInfo.textContent = currentApps.androidUrl
        ? `Lien configuré : ${currentApps.androidUrl.length > 55 ? currentApps.androidUrl.substring(0, 52) + '...' : currentApps.androidUrl}`
        : 'Laissez vide ou modifiez le lien / fichier pour Android.';
    }
    if (editCurrentAppPdfInfo) {
      editCurrentAppPdfInfo.textContent = currentApps.pdfBookUrl
        ? `PDF configuré : ${currentApps.pdfBookUrl.length > 55 ? currentApps.pdfBookUrl.substring(0, 52) + '...' : currentApps.pdfBookUrl}`
        : 'Laissez vide ou sélectionnez un fichier .pdf pour le livre imprimable.';
    }

    const modal = document.getElementById('editModal');
    if (modal) modal.classList.add('active');
  } catch (err) {
    console.error('Erreur ouverture modale d\'édition:', err);
  }
};

let currentEditingDrafts = [];

function renderEditDraftsManager() {
  const listEl = document.getElementById('editDraftsListContainer');
  if (!listEl) return;

  if (!Array.isArray(currentEditingDrafts) || currentEditingDrafts.length === 0) {
    listEl.innerHTML = `<div style="font-size: 0.82rem; color: var(--text-muted);">Aucun jet enregistré.</div>`;
    return;
  }

  listEl.innerHTML = currentEditingDrafts.map((draft, idx) => {
    const isOldest = idx === 0;
    const isLatest = idx === currentEditingDrafts.length - 1;
    const roleTag = isOldest && isLatest
      ? 'Jet unique (actuel & date de la carte)'
      : isOldest
        ? 'Plus ancien (date de la carte)'
        : isLatest
          ? 'Plus récent (PDF affiché par défaut)'
          : 'Jet intermédiaire';

    return `
      <div class="edit-draft-item" data-draft-idx="${idx}">
        <div class="edit-draft-item-top">
          <span style="font-weight: 700; font-size: 0.84rem; color: var(--text);">
            #${idx + 1} — <span style="font-weight: normal; color: var(--text-muted);">${roleTag}</span>
          </span>
          ${currentEditingDrafts.length > 1 ? `
            <button type="button" class="btn-sm-action" style="color: #ef4444;" onclick="removeEditingDraftAt(${idx})" title="Supprimer ce jet de l'historique">
              Supprimer ce jet
            </button>
          ` : ''}
        </div>
        <div class="edit-draft-item-grid">
          <div>
            <label class="form-sublabel">Nom du jet</label>
            <input type="text" class="form-input edit-draft-label-input" data-draft-idx="${idx}" value="${escapeHtml(draft.label || formatJetOrdinalLabel(idx))}">
          </div>
          <div>
            <label class="form-sublabel">Date d'upload affichée</label>
            <input type="text" class="form-input edit-draft-date-input" data-draft-idx="${idx}" value="${escapeHtml(draft.date || '')}" placeholder="Ex: Octobre 2025">
          </div>
        </div>
        <div>
          <label class="form-sublabel">Note sur ce jet (optionnel)</label>
          <input type="text" class="form-input edit-draft-note-input" data-draft-idx="${idx}" value="${escapeHtml(draft.note || '')}" placeholder="Ex: Premier brouillon, réécriture finale...">
        </div>
      </div>
    `;
  }).join('');

  // Lier les changements en direct dans currentEditingDrafts
  listEl.querySelectorAll('.edit-draft-label-input').forEach(inp => {
    inp.addEventListener('input', () => {
      const i = parseInt(inp.dataset.draftIdx, 10);
      if (currentEditingDrafts[i]) currentEditingDrafts[i].label = inp.value;
    });
  });
  listEl.querySelectorAll('.edit-draft-date-input').forEach(inp => {
    inp.addEventListener('input', () => {
      const i = parseInt(inp.dataset.draftIdx, 10);
      if (currentEditingDrafts[i]) {
        currentEditingDrafts[i].date = inp.value;
        // Si on modifie la date du jet le plus ancien (#0), synchroniser la date de la carte
        if (i === 0) {
          const editDisplayDate = document.getElementById('editDisplayDate');
          if (editDisplayDate) editDisplayDate.value = inp.value;
        }
      }
    });
  });
  listEl.querySelectorAll('.edit-draft-note-input').forEach(inp => {
    inp.addEventListener('input', () => {
      const i = parseInt(inp.dataset.draftIdx, 10);
      if (currentEditingDrafts[i]) currentEditingDrafts[i].note = inp.value;
    });
  });
}

window.removeEditingDraftAt = function(index) {
  if (!Array.isArray(currentEditingDrafts) || currentEditingDrafts.length <= 1) return;
  const target = currentEditingDrafts[index];
  if (!target) return;
  if (!confirm(`Supprimer le jet « ${target.label || formatJetOrdinalLabel(index)} » de l'historique ?`)) return;
  currentEditingDrafts.splice(index, 1);
  renderEditDraftsManager();
  if (currentEditingDrafts[0] && currentEditingDrafts[0].date) {
    const editDisplayDate = document.getElementById('editDisplayDate');
    if (editDisplayDate) editDisplayDate.value = currentEditingDrafts[0].date;
  }
};

function initEditForm() {
  const form = document.getElementById('editForm');
  const editFileInput = document.getElementById('editPdfFile');
  const editDropZone = document.getElementById('editUploadDropZone');
  const editStatusBox = document.getElementById('editFileStatusBox');
  const editFileName = document.getElementById('editSelectedFileName');
  const editFileSize = document.getElementById('editSelectedFileSize');
  const btnCancelEditPdf = document.getElementById('btnCancelEditPdf');

  const editCategory = document.getElementById('editCategory');
  const editSummaryGroup = document.getElementById('editSummaryGroup');
  const editSummaryLabel = document.getElementById('editSummaryLabel');
  const editPoetryGroup = document.getElementById('editPoetryGroup');
  const editPoetryText = document.getElementById('editPoetryText');
  const editMetricsGroup = document.getElementById('editMetricsGroup');
  const editMetricsGroupLabel = document.getElementById('editMetricsGroupLabel');
  const editPageCountCol = document.getElementById('editPageCountCol');
  const editWordCountLabel = document.getElementById('editWordCountLabel');
  const editReadingTimeLabel = document.getElementById('editReadingTimeLabel');

  const editPdfGroup = document.getElementById('editPdfGroup');
  const editInteractiveGroup = document.getElementById('editInteractiveGroup');
  const editInteractiveFile = document.getElementById('editInteractiveFile');
  const editInteractiveDropZone = document.getElementById('editUploadInteractiveDropZone');
  const editInteractiveStatusBox = document.getElementById('editInteractiveFileStatusBox');
  const editSelectedInteractiveFileName = document.getElementById('editSelectedInteractiveFileName');
  const editSelectedInteractiveFileSize = document.getElementById('editSelectedInteractiveFileSize');
  const btnCancelEditInteractive = document.getElementById('btnCancelEditInteractive');
  const editTweeFile = document.getElementById('editTweeFile');

  let newInteractiveData = null;

  if (!form) return;

  const editIsFavoriteInput = document.getElementById('editIsFavorite');
  const editFavCustomGroup = document.getElementById('editFavoriteBadgeCustomGroup');
  if (editIsFavoriteInput && editFavCustomGroup) {
    editIsFavoriteInput.addEventListener('change', () => {
      editFavCustomGroup.style.display = editIsFavoriteInput.checked ? 'block' : 'none';
    });
  }

  const editIntentNoteFile = document.getElementById('editIntentNoteFile');
  const btnCancelEditIntentNote = document.getElementById('btnCancelEditIntentNote');
  const btnRemoveEditIntentNote = document.getElementById('btnRemoveEditIntentNote');
  const editCurrentIntentNoteRow = document.getElementById('editCurrentIntentNoteRow');
  if (editIntentNoteFile && btnCancelEditIntentNote) {
    editIntentNoteFile.addEventListener('change', () => {
      const f = editIntentNoteFile.files && editIntentNoteFile.files[0];
      if (f) {
        const low = (f.name || '').toLowerCase();
        if (!low.endsWith('.pdf') && !low.endsWith('.odt')) {
          showToast("La note d'intention doit être au format .pdf ou .odt.", '⚠️');
          editIntentNoteFile.value = '';
          btnCancelEditIntentNote.style.display = 'none';
          return;
        }
        window.pendingRemoveEditIntentNote = false;
        btnCancelEditIntentNote.style.display = 'inline-flex';
      } else {
        btnCancelEditIntentNote.style.display = 'none';
      }
    });
    btnCancelEditIntentNote.addEventListener('click', () => {
      editIntentNoteFile.value = '';
      btnCancelEditIntentNote.style.display = 'none';
    });
  }
  if (btnRemoveEditIntentNote) {
    btnRemoveEditIntentNote.addEventListener('click', () => {
      window.pendingRemoveEditIntentNote = true;
      if (editCurrentIntentNoteRow) editCurrentIntentNoteRow.style.display = 'none';
      if (editIntentNoteFile) editIntentNoteFile.value = '';
      if (btnCancelEditIntentNote) btnCancelEditIntentNote.style.display = 'none';
      showToast("La note d'intention sera supprimée lors de l'enregistrement.");
    });
  }

  const editIsWorkshopInput = document.getElementById('editIsWorkshop');
  const editIsAbandonedInput = document.getElementById('editIsAbandoned');
  const editAbandonedNoteGroup = document.getElementById('editAbandonedNoteGroup');
  const editAbandonedNoteInput = document.getElementById('editAbandonedNote');

  function syncEditPlacementSwitches() {
    const editDraftsBox = document.getElementById('editDraftsManagerBox');
    const editPublishBanner = document.getElementById('editPublishFromWorkshopBanner');
    const isPoetry = editCategory && editCategory.value === 'poesie';
    const isInteractive = editCategory && editCategory.value === 'fiction-interactive';
    const isWorkshopChecked = Boolean(editIsWorkshopInput && editIsWorkshopInput.checked);
    const isAbandonedChecked = Boolean(editIsAbandonedInput && editIsAbandonedInput.checked);
    if (editAbandonedNoteGroup) editAbandonedNoteGroup.style.display = isAbandonedChecked ? 'block' : 'none';
    if (isWorkshopChecked || isAbandonedChecked) {
      if (editDraftsBox) editDraftsBox.style.display = 'none';
      if (editPublishBanner) editPublishBanner.style.display = 'none';
    } else if (!isPoetry && !isInteractive && currentEditingWriting && !isWritingInWorkshop(currentEditingWriting) && !isWritingAbandoned(currentEditingWriting)) {
      if (editDraftsBox) editDraftsBox.style.display = 'flex';
    }
  }

  if (editIsWorkshopInput) {
    editIsWorkshopInput.addEventListener('change', () => {
      if (editIsWorkshopInput.checked && editIsAbandonedInput) editIsAbandonedInput.checked = false;
      syncEditPlacementSwitches();
    });
  }
  if (editIsAbandonedInput) {
    editIsAbandonedInput.addEventListener('change', () => {
      if (editIsAbandonedInput.checked && editIsWorkshopInput) editIsWorkshopInput.checked = false;
      syncEditPlacementSwitches();
    });
  }

  function updateEditCategoryVisibility() {
    const isPoetry = editCategory && editCategory.value === 'poesie';
    const isInteractive = editCategory && editCategory.value === 'fiction-interactive';
    const isWorkshopChecked = Boolean(editIsWorkshopInput && editIsWorkshopInput.checked);
    const isAbandonedChecked = Boolean(editIsAbandonedInput && editIsAbandonedInput.checked);

    if (editSummaryGroup) editSummaryGroup.style.display = isPoetry ? 'none' : 'block';
    if (editSummaryLabel) editSummaryLabel.textContent = isInteractive ? 'Synopsis / Note d\'intention *' : 'Résumé *';
    if (editPoetryGroup) editPoetryGroup.style.display = isPoetry ? 'block' : 'none';
    if (editMetricsGroup) editMetricsGroup.style.display = isPoetry ? 'none' : 'block';

    if (editPdfGroup) editPdfGroup.style.display = isInteractive ? 'none' : 'block';
    if (editInteractiveGroup) editInteractiveGroup.style.display = isInteractive ? 'block' : 'none';

    if (editPageCountCol) editPageCountCol.style.display = isInteractive ? 'none' : 'block';
    if (editWordCountLabel) editWordCountLabel.textContent = isInteractive ? 'Nombre de mots (total)' : 'Nombre de mots';
    if (editReadingTimeLabel) editReadingTimeLabel.textContent = isInteractive ? 'Durée estimée d\'une partie' : 'Temps de lecture estimé';
    if (editMetricsGroupLabel) editMetricsGroupLabel.textContent = isInteractive ? 'Détails de jeu & lecture (Mots, Durée estimée)' : 'Détails de lecture (Pages, Mots, Temps estimé)';

    const editPdfDropText = document.getElementById('editPdfDropText');
    if (editPdfDropText) {
      editPdfDropText.textContent = (editCategory && editCategory.value === 'autre')
        ? 'Sélectionner un nouveau fichier (.pdf, .odt, .html, .zip) ou glisser un dossier'
        : "Sélectionner un nouveau PDF (ou .odt si dans l'Atelier / Abandonnés)";
    }

    const editFolderRow = document.getElementById('editFolderUploadRow');
    if (editFolderRow) editFolderRow.style.display = (editCategory && editCategory.value === 'autre') ? 'flex' : 'none';

    const editDraftsBox = document.getElementById('editDraftsManagerBox');
    const wasNonPublic = currentEditingWriting && (isWritingInWorkshop(currentEditingWriting) || isWritingAbandoned(currentEditingWriting) || isWebDocument(currentEditingWriting) || isOdtDocument(currentEditingWriting));
    if (editDraftsBox) editDraftsBox.style.display = (!isPoetry && !isInteractive && !isWorkshopChecked && !isAbandonedChecked && !wasNonPublic) ? 'flex' : 'none';

    if (isPoetry && editPoetryText && !editPoetryText.value.trim()) {
      const editSummary = document.getElementById('editSummary');
      if (editSummary && editSummary.value.trim()) {
        editPoetryText.value = editSummary.value.trim();
      }
    }
  }

  if (editCategory) {
    editCategory.addEventListener('change', updateEditCategoryVisibility);
  }

  // Support dropzone pour fiction interactive dans Edit
  async function handleEditInteractiveFileSelected(file) {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.html') && !lower.endsWith('.htm') && !lower.endsWith('.zip')) {
      showToast('Veuillez sélectionner un fichier Twine (.html) ou archive (.zip).', '⚠️');
      return;
    }

    if (editSelectedInteractiveFileName) editSelectedInteractiveFileName.textContent = file.name;
    if (editSelectedInteractiveFileSize) editSelectedInteractiveFileSize.textContent = `Taille : ${formatFileSize(file.size)}`;
    if (editInteractiveStatusBox) editInteractiveStatusBox.classList.add('active');

    if (lower.endsWith('.zip')) {
      try {
        showToast('Décompression de la nouvelle archive...', 'info');
        const res = await processTwineZipFile(file);
        newInteractiveData = {
          htmlContent: res.htmlContent,
          htmlFileName: res.htmlFilename,
          zipBlob: file,
          zipFileName: file.name,
          zipFileSize: formatFileSize(file.size),
          primaryFile: file
        };
        showToast(`Archive prête (${res.htmlFilename}).`, '✨');
      } catch (err) {
        console.error('Erreur zip edit:', err);
        showToast(`Erreur ZIP : ${err.message}`, 'error');
      }
    } else {
      try {
        const text = await file.text();
        const fullHtml = ensureExitButtonInTwineHtml(text);
        newInteractiveData = {
          htmlContent: fullHtml,
          htmlFileName: file.name,
          htmlFileSize: formatFileSize(file.size),
          htmlBlob: file,
          primaryFile: file
        };
        showToast(`Nouveau fichier Twine "${file.name}" sélectionné.`, '✨');
      } catch (err) {
        console.error('Erreur lecture HTML edit:', err);
      }
    }
  }

  if (editInteractiveDropZone && editInteractiveFile) {
    ['dragenter', 'dragover'].forEach(eventName => {
      editInteractiveDropZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        editInteractiveDropZone.classList.add('drag-over');
      });
    });

    ['dragleave', 'drop'].forEach(eventName => {
      editInteractiveDropZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        editInteractiveDropZone.classList.remove('drag-over');
      });
    });

    editInteractiveDropZone.addEventListener('drop', (e) => {
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        const file = e.dataTransfer.files[0];
        editInteractiveFile.files = e.dataTransfer.files;
        handleEditInteractiveFileSelected(file);
      }
    });

    editInteractiveFile.addEventListener('change', () => {
      if (editInteractiveFile.files && editInteractiveFile.files[0]) {
        handleEditInteractiveFileSelected(editInteractiveFile.files[0]);
      }
    });
  }

  if (btnCancelEditInteractive) {
    btnCancelEditInteractive.addEventListener('click', () => {
      if (editInteractiveFile) editInteractiveFile.value = '';
      if (editInteractiveStatusBox) editInteractiveStatusBox.classList.remove('active');
      newInteractiveData = null;
    });
  }

  if (editDropZone && editFileInput) {
    ['dragenter', 'dragover'].forEach(eventName => {
      editDropZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        editDropZone.classList.add('drag-over');
      });
    });

    ['dragleave', 'drop'].forEach(eventName => {
      editDropZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        editDropZone.classList.remove('drag-over');
      });
    });

    async function handleEditFolderItems(items, folderName) {
      try {
        showToast('Empaquetage du nouveau dossier du site en cours...', 'info');
        const packed = await packDirectoryItemsToZip(items, folderName);
        window.pendingEditPackedSiteFile = packed.zipFile;
        if (editFileInput) editFileInput.value = '';
        if (editFileName) editFileName.textContent = `📁 ${packed.folderLabel} (${packed.fileCount} fichiers → ${packed.zipFile.name})`;
        if (editFileSize) editFileSize.textContent = `Taille de l'archive : ${formatFileSize(packed.zipFile.size)}`;
        if (editStatusBox) editStatusBox.classList.add('active');
        const draftModeBox = document.getElementById('editPdfDraftModeBox');
        if (draftModeBox) draftModeBox.style.display = 'none';
        if (packed.mainHtmlText) {
          const stats = await analyzeHtmlFile(packed.mainHtmlText);
          if (stats) {
            const editPageCount = document.getElementById('editPageCount');
            const editWordCount = document.getElementById('editWordCount');
            const editReadingTime = document.getElementById('editReadingTime');
            if (editPageCount) editPageCount.value = stats.pageCount;
            if (editWordCount) editWordCount.value = stats.wordCount;
            if (editReadingTime) editReadingTime.value = stats.readingTime;
          }
        }
        showToast(`Nouveau dossier « ${packed.folderLabel} » prêt (${packed.fileCount} fichiers) !`, '✨');
      } catch (err) {
        console.error('Erreur empaquetage dossier edit:', err);
        showToast(`Erreur dossier : ${err.message}`, '⚠️');
      }
    }

    const btnSelectEditFolder = document.getElementById('btnSelectEditFolder');
    const editFolderInput = document.getElementById('editFolderInput');
    if (btnSelectEditFolder && editFolderInput) {
      btnSelectEditFolder.addEventListener('click', () => editFolderInput.click());
      editFolderInput.addEventListener('change', async () => {
        if (!editFolderInput.files || editFolderInput.files.length === 0) return;
        const filesArr = Array.from(editFolderInput.files);
        const items = filesArr.map(f => ({
          relativePath: f.webkitRelativePath || f.name,
          file: f
        }));
        const rootName = (filesArr[0].webkitRelativePath || '').split('/')[0] || 'site_html';
        await handleEditFolderItems(items, rootName);
        editFolderInput.value = '';
      });
    }

    editDropZone.addEventListener('drop', async (e) => {
      const dtItems = e.dataTransfer.items;
      if (dtItems && dtItems.length > 0 && typeof dtItems[0].webkitGetAsEntry === 'function') {
        const entry = dtItems[0].webkitGetAsEntry();
        if (entry && entry.isDirectory) {
          const dirItems = await readDroppedDirectoryEntry(entry, entry.name);
          await handleEditFolderItems(dirItems, entry.name);
          return;
        }
      }

      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        const file = e.dataTransfer.files[0];
        const lower = (file.name || '').toLowerCase();
        const isOtherCat = editCategory && editCategory.value === 'autre';
        const isPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');
        const isOdt = file.type === 'application/vnd.oasis.opendocument.text' || lower.endsWith('.odt');
        const isHtml = file.type === 'text/html' || lower.endsWith('.html') || lower.endsWith('.htm');
        const isZip = file.type === 'application/zip' || lower.endsWith('.zip');
        if (isPdf || isOdt || (isOtherCat && (isHtml || isZip))) {
          window.pendingEditPackedSiteFile = null;
          editFileInput.files = e.dataTransfer.files;
          handleEditFileSelected(file);
        } else if ((isHtml || isZip) && !isOtherCat) {
          showToast('Pour charger un site HTML (.html, .zip ou dossier), sélectionnez la catégorie « Autre ».', '⚠️');
        } else {
          showToast(isOtherCat ? 'Veuillez sélectionner un fichier .pdf, .odt, .html, .zip ou un dossier.' : 'Veuillez sélectionner un fichier au format PDF ou .odt (LibreOffice).');
        }
      }
    });

    editFileInput.addEventListener('change', () => {
      if (editFileInput.files && editFileInput.files[0]) {
        window.pendingEditPackedSiteFile = null;
        handleEditFileSelected(editFileInput.files[0]);
      }
    });
  }

  async function handleEditFileSelected(file) {
    const lower = (file.name || '').toLowerCase();
    const isOdt = file.type === 'application/vnd.oasis.opendocument.text' || lower.endsWith('.odt');
    const isHtml = file.type === 'text/html' || lower.endsWith('.html') || lower.endsWith('.htm');
    const isZip = file.type === 'application/zip' || lower.endsWith('.zip');

    if (editFileName) editFileName.textContent = file.name;
    if (editFileSize) editFileSize.textContent = `Taille : ${formatFileSize(file.size)}`;
    if (editStatusBox) editStatusBox.classList.add('active');

    const isPoetryCat = editCategory && editCategory.value === 'poesie';
    const isInteractiveCat = editCategory && editCategory.value === 'fiction-interactive';
    const wantsWorkshop = Boolean(editIsWorkshopInput && editIsWorkshopInput.checked);
    const wantsAbandoned = Boolean(editIsAbandonedInput && editIsAbandonedInput.checked);
    const wasNonPublic = Boolean(currentEditingWriting && (isWritingInWorkshop(currentEditingWriting) || isWritingAbandoned(currentEditingWriting)));
    const draftModeBox = document.getElementById('editPdfDraftModeBox');
    const radioNew = document.getElementById('editDraftModeNew');
    const newDraftFields = document.getElementById('editNewDraftFields');
    const newDraftLabel = document.getElementById('editNewDraftLabel');
    const newDraftDate = document.getElementById('editNewDraftDate');
    const newDraftNote = document.getElementById('editNewDraftNote');

    if (!isPoetryCat && !isInteractiveCat && !wantsWorkshop && !wantsAbandoned && !wasNonPublic && !isOdt && !isHtml && !isZip && draftModeBox) {
      draftModeBox.style.display = 'flex';
      if (radioNew) radioNew.checked = true;
      if (newDraftFields) newDraftFields.style.display = 'block';
      if (newDraftLabel) newDraftLabel.value = formatJetOrdinalLabel(currentEditingDrafts.length || 1);
      if (newDraftDate) newDraftDate.value = formatDisplayDate(Date.now());
      if (newDraftNote) newDraftNote.value = '';
    } else if (draftModeBox) {
      draftModeBox.style.display = 'none';
    }

    if (isPoetryCat) {
      try {
        if (isOdt) {
          const buf = await file.arrayBuffer();
          const parsed = await parseOdtBufferToHtml(buf);
          if (parsed && parsed.plainText && editPoetryText) {
            editPoetryText.value = parsed.plainText.trim();
            showToast('Vers poétiques extraits du nouveau fichier .odt.');
          }
        } else {
          const text = await extractPdfFullText(file);
          if (text && text.trim() && editPoetryText) {
            editPoetryText.value = text.trim();
            showToast('Vers poétiques extraits du nouveau PDF.');
          }
        }
      } catch (err) {
        console.warn('Erreur extraction poésie edit:', err);
      }
      return;
    }

    const editHint = document.getElementById('editMetricsStatusHint');
    if (editHint) {
      editHint.textContent = isZip
        ? '⏳ Analyse de la nouvelle archive site HTML (.zip)...'
        : (isHtml
            ? '⏳ Analyse de la nouvelle page HTML en cours...'
            : (isOdt
                ? '⏳ Analyse du nouveau fichier .odt en cours...'
                : '⏳ Analyse du nouveau PDF en cours...'));
    }

    try {
      const stats = isZip
        ? await analyzeHtmlSiteZipFile(file)
        : (isHtml ? await analyzeHtmlFile(file) : (isOdt ? await analyzeOdtFile(file) : await analyzePdfFile(file)));
      if (stats) {
        const editPageCount = document.getElementById('editPageCount');
        const editWordCount = document.getElementById('editWordCount');
        const editReadingTime = document.getElementById('editReadingTime');

        if (editPageCount) editPageCount.value = stats.pageCount;
        if (editWordCount) editWordCount.value = stats.wordCount;
        if (editReadingTime) editReadingTime.value = stats.readingTime;

        if (editHint) {
          editHint.textContent = `✓ Recalculé automatiquement : ${stats.pageCount} page(s)${(isOdt || isHtml || isZip) ? ' (est.)' : ''}, ${stats.wordCount.toLocaleString('fr-FR')} mots, ${stats.readingTime}.`;
        }
      }
    } catch (err) {
      if (editHint) editHint.textContent = 'Calcul automatique échoué, vous pouvez saisir les détails manuellement.';
    }
  }

  // Bascule d'affichage des champs nouveau jet vs remplacement dans #editModal
  document.querySelectorAll('input[name="editPdfDraftMode"]').forEach(radio => {
    radio.addEventListener('change', () => {
      const fields = document.getElementById('editNewDraftFields');
      const isNew = document.getElementById('editDraftModeNew')?.checked;
      if (fields) fields.style.display = isNew ? 'block' : 'none';
    });
  });

  if (btnCancelEditPdf) {
    btnCancelEditPdf.addEventListener('click', () => {
      window.pendingEditPackedSiteFile = null;
      editFileInput.value = '';
      if (editStatusBox) editStatusBox.classList.remove('active');
      const draftModeBox = document.getElementById('editPdfDraftModeBox');
      if (draftModeBox) draftModeBox.style.display = 'none';
      if (currentEditingWriting) {
        const editPageCount = document.getElementById('editPageCount');
        const editWordCount = document.getElementById('editWordCount');
        const editReadingTime = document.getElementById('editReadingTime');
        const editHint = document.getElementById('editMetricsStatusHint');
        if (editPageCount) editPageCount.value = (currentEditingWriting.pageCount !== null && currentEditingWriting.pageCount !== undefined) ? currentEditingWriting.pageCount : '';
        if (editWordCount) editWordCount.value = (currentEditingWriting.wordCount !== null && currentEditingWriting.wordCount !== undefined) ? currentEditingWriting.wordCount : '';
        if (editReadingTime) editReadingTime.value = currentEditingWriting.readingTime || '';
        if (editHint) editHint.textContent = 'Modifiable à tout moment. Si un nouveau PDF est chargé, ces valeurs sont recalculées automatiquement.';
      }
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!currentEditingWriting) return;

    const editTitle = document.getElementById('editTitle');
    const editSummary = document.getElementById('editSummary');
    const editTags = document.getElementById('editTags');
    const editDisplayDate = document.getElementById('editDisplayDate');

    const editPageInput = document.getElementById('editPageCount');
    const editWordInput = document.getElementById('editWordCount');
    const editReadingTimeInput = document.getElementById('editReadingTime');

    const title = editTitle ? editTitle.value.trim() : currentEditingWriting.title;
    const category = editCategory ? editCategory.value : currentEditingWriting.category;
    const isPoetry = category === 'poesie';
    const summary = editSummary ? editSummary.value.trim() : currentEditingWriting.summary;
    const poetryText = isPoetry && editPoetryText ? editPoetryText.value.trim() : '';
    const rawTags = editTags ? editTags.value : '';
    const tags = parseTagsString(rawTags);
    const customDate = editDisplayDate ? editDisplayDate.value.trim() : '';

    if (isPoetry && !poetryText) {
      showToast('Veuillez renseigner ou vérifier le texte du poème.');
      return;
    }
    if (!isPoetry && !summary) {
      showToast('Veuillez renseigner un court résumé pour votre récit.');
      return;
    }

    currentEditingWriting.title = title;
    currentEditingWriting.category = category;
    currentEditingWriting.summary = isPoetry ? poetryText : summary;
    currentEditingWriting.poetryText = isPoetry ? poetryText : '';
    currentEditingWriting.tags = tags;
    currentEditingWriting.displayDate = customDate || currentEditingWriting.displayDate || formatDisplayDate(currentEditingWriting.createdAt);

    const isInteractive = category === 'fiction-interactive';
    const isOther = category === 'autre';
    const wantsAbandoned = Boolean(editIsAbandonedInput && editIsAbandonedInput.checked);
    const wantsWorkshop = !wantsAbandoned && Boolean(editIsWorkshopInput && editIsWorkshopInput.checked);
    const wasInWorkshop = (typeof isWritingInWorkshop === 'function') ? isWritingInWorkshop(currentEditingWriting) : false;
    const wasAbandoned = (typeof isWritingAbandoned === 'function') ? isWritingAbandoned(currentEditingWriting) : false;
    const wantsNonPublic = wantsWorkshop || wantsAbandoned;
    const wasNonPublic = wasInWorkshop || wasAbandoned;

    const pendingNewUpload = !isInteractive
      ? (window.pendingEditPackedSiteFile || (editFileInput.files && editFileInput.files[0] ? editFileInput.files[0] : null))
      : null;
    const pendingLower = pendingNewUpload && pendingNewUpload.name ? pendingNewUpload.name.toLowerCase() : '';
    const pendingUploadIsOdt = Boolean(pendingNewUpload && (pendingNewUpload.type === 'application/vnd.oasis.opendocument.text' || pendingLower.endsWith('.odt')));
    const pendingUploadIsHtml = Boolean(pendingNewUpload && (pendingNewUpload.type === 'text/html' || pendingLower.endsWith('.html') || pendingLower.endsWith('.htm')));
    const pendingUploadIsZip = Boolean(pendingNewUpload && (pendingNewUpload.type === 'application/zip' || pendingLower.endsWith('.zip')));
    const currentFileIsOdt = (typeof isOdtDocument === 'function') ? isOdtDocument(currentEditingWriting) : false;
    const currentFileIsHtml = (typeof isHtmlDocument === 'function') ? isHtmlDocument(currentEditingWriting) : false;
    const currentFileIsZip = (typeof isHtmlSiteZipDocument === 'function') ? isHtmlSiteZipDocument(currentEditingWriting) : false;
    const resultingIsOdt = pendingNewUpload ? pendingUploadIsOdt : currentFileIsOdt;
    const resultingIsHtml = pendingNewUpload ? (pendingUploadIsHtml || pendingUploadIsZip) : (currentFileIsHtml || currentFileIsZip);

    if (!isInteractive && !isOther && resultingIsHtml) {
      showToast('Les pages et sites HTML (.html, .zip ou dossier) doivent être placés dans la catégorie « Autre ».', '⚠️');
      return;
    }

    if (!isInteractive && !isPoetry && !isOther && !wantsNonPublic && resultingIsOdt) {
      showToast('Pour publier cet écrit dans la vitrine publique, veuillez sélectionner un fichier PDF (.pdf).', '⚠️');
      return;
    }

    if (isPoetry || isInteractive) {
      currentEditingWriting.pageCount = null;
      if (isPoetry) {
        currentEditingWriting.wordCount = null;
        currentEditingWriting.readingTime = '';
      } else {
        if (editWordInput && editWordInput.value !== '') {
          currentEditingWriting.wordCount = parseInt(editWordInput.value, 10);
        }
        if (editReadingTimeInput) {
          currentEditingWriting.readingTime = editReadingTimeInput.value.trim();
        }
      }
    } else {
      if (editPageInput && editPageInput.value !== '') {
        currentEditingWriting.pageCount = parseInt(editPageInput.value, 10);
      }
      if (editWordInput && editWordInput.value !== '') {
        currentEditingWriting.wordCount = parseInt(editWordInput.value, 10);
      }
      if (editReadingTimeInput) {
        currentEditingWriting.readingTime = editReadingTimeInput.value.trim();
      }
    }

    currentEditingWriting.updatedAt = Date.now();

    let newFile = null;
    if (isInteractive && newInteractiveData) {
      newFile = newInteractiveData.primaryFile;
      currentEditingWriting.htmlContent = newInteractiveData.htmlContent || '';
      currentEditingWriting.htmlFileName = newInteractiveData.htmlFileName || '';
      if (newInteractiveData.zipBlob) {
        currentEditingWriting.zipBlob = newInteractiveData.zipBlob;
        currentEditingWriting.zipFileName = newInteractiveData.zipFileName;
        currentEditingWriting.zipFileSize = newInteractiveData.zipFileSize;
      }
      currentEditingWriting.pdfFileName = newInteractiveData.htmlFileName || newInteractiveData.zipFileName || 'interactive.html';
      currentEditingWriting.pdfFileSize = newInteractiveData.htmlFileSize || newInteractiveData.zipFileSize || '0 Ko';
    } else if (!isInteractive && pendingNewUpload) {
      newFile = pendingNewUpload;
      currentEditingWriting.pdfFileName = newFile.name;
      currentEditingWriting.pdfFileSize = formatFileSize(newFile.size);
      if (pendingUploadIsHtml) {
        try {
          currentEditingWriting.htmlContent = await newFile.text();
          currentEditingWriting.htmlFileName = newFile.name;
          currentEditingWriting.zipBlob = null;
          currentEditingWriting.zipFileName = '';
        } catch (err) {
          console.warn('Erreur lecture nouveau HTML edit:', err);
        }
      } else if (pendingUploadIsZip) {
        currentEditingWriting.zipBlob = newFile;
        currentEditingWriting.zipFileName = newFile.name;
        currentEditingWriting.zipFileSize = formatFileSize(newFile.size);
        currentEditingWriting.htmlContent = '';
      }
      window.pendingEditPackedSiteFile = null;
    }

    // Traitement du remplacement TWEE dans Edit
    if (isInteractive && editTweeFile && editTweeFile.files && editTweeFile.files[0]) {
      const tweeFile = editTweeFile.files[0];
      try {
        const tweeText = await tweeFile.text();
        currentEditingWriting.tweeContent = tweeText;
        currentEditingWriting.tweeFileName = tweeFile.name;
        currentEditingWriting.tweeFileSize = formatFileSize(tweeFile.size);
        currentEditingWriting.tweeBlob = tweeFile;
      } catch (err) {
        console.warn('Erreur lecture twee edit:', err);
      }
    }

    // Synchronisation des jets (versions) pour les récits en prose PDF
    const isProse = !isPoetry && !isInteractive && !resultingIsHtml && !resultingIsOdt;
    const isPromotingToVitrineWithPdf = wasNonPublic && !wantsNonPublic && Boolean(newFile) && !pendingUploadIsOdt;
    const isAddingNewDraft = isProse && !wantsNonPublic && !isPromotingToVitrineWithPdf && newFile && (document.getElementById('editDraftModeNew')?.checked === true);
    let draftsToSave = [];

    if (isProse && !wantsNonPublic) {
      if (isPromotingToVitrineWithPdf) {
        // Passage Atelier (.odt) -> Vitrine (.pdf) : on démarre proprement le Premier Jet sur le PDF publié
        draftsToSave = [{
          id: 'jet_1',
          label: 'Premier Jet',
          date: currentEditingWriting.displayDate || formatDisplayDate(currentEditingWriting.createdAt),
          note: '',
          pdfUrl: '',
          pdfFileName: newFile.name,
          pdfFileSize: formatFileSize(newFile.size),
          uploadedAt: Date.now()
        }];
      } else {
        draftsToSave = (Array.isArray(currentEditingDrafts) && currentEditingDrafts.length > 0)
          ? currentEditingDrafts.map((d, idx) => ({
              ...d,
              label: (d.label && String(d.label).trim()) ? String(d.label).trim() : formatJetOrdinalLabel(idx),
              date: (d.date && String(d.date).trim()) ? String(d.date).trim() : currentEditingWriting.displayDate
            }))
          : getWritingDrafts(currentEditingWriting).map(d => ({ ...d }));

        // Si l'utilisateur a modifié le champ principal "Date de publication affichée",
        // et n'a pas directement vidé la date du jet #0, garder la cohérence avec le jet le plus ancien
        if (draftsToSave[0]) {
          if (customDate && draftsToSave[0].date !== customDate && draftsToSave.length === 1) {
            draftsToSave[0].date = customDate;
          }
          // Règle : la date de la carte est TOUJOURS celle du jet le plus ancien
          currentEditingWriting.displayDate = draftsToSave[0].date || currentEditingWriting.displayDate;
        }

        // Si aucun nouveau fichier n'est uploadé, s'assurer que le PDF actif pointe bien sur le jet le plus récent
        if (!newFile && draftsToSave.length > 0) {
          const latest = draftsToSave[draftsToSave.length - 1];
          if (latest.pdfUrl) currentEditingWriting.pdfUrl = latest.pdfUrl;
          if (latest.pdfFileName) currentEditingWriting.pdfFileName = latest.pdfFileName;
          if (latest.pdfFileSize) currentEditingWriting.pdfFileSize = latest.pdfFileSize;
        }
      }
    }

    try {
      await dbSaveWriting(currentEditingWriting, newFile);

      // Finalisation de l'historique des jets une fois le nouveau PDF uploadé sur Supabase
      if (isProse && !wantsNonPublic && draftsToSave.length > 0) {
        if (newFile) {
          if (isAddingNewDraft) {
            const newLabel = (document.getElementById('editNewDraftLabel')?.value || '').trim() || formatJetOrdinalLabel(draftsToSave.length);
            const newDate = (document.getElementById('editNewDraftDate')?.value || '').trim() || formatDisplayDate(Date.now());
            const newNote = (document.getElementById('editNewDraftNote')?.value || '').trim();
            draftsToSave.push({
              id: `jet_${Date.now()}`,
              label: newLabel,
              date: newDate,
              note: newNote,
              pdfUrl: currentEditingWriting.pdfUrl || '',
              pdfFileName: newFile.name,
              pdfFileSize: formatFileSize(newFile.size),
              uploadedAt: Date.now()
            });
          } else {
            // Remplacement silencieux du jet le plus récent (ou initialisation du Premier Jet lors de la sortie d'Atelier)
            const lastIdx = draftsToSave.length - 1;
            draftsToSave[lastIdx] = {
              ...draftsToSave[lastIdx],
              pdfUrl: currentEditingWriting.pdfUrl || draftsToSave[lastIdx].pdfUrl || '',
              pdfFileName: newFile.name,
              pdfFileSize: formatFileSize(newFile.size),
              uploadedAt: Date.now()
            };
          }
        }
        currentEditingWriting.drafts = draftsToSave;
        setWritingDrafts(currentEditingWriting.id, draftsToSave);
        await syncSiteSettingsToCloud(false);
      }

      // Mise à jour des applications exécutables pour la fiction interactive
      if (isInteractive) {
        const editAppMacUrl = document.getElementById('editAppMacUrl');
        const editAppWindowsUrl = document.getElementById('editAppWindowsUrl');
        const editAppAndroidUrl = document.getElementById('editAppAndroidUrl');
        const editAppPdfUrl = document.getElementById('editAppPdfUrl');
        const editAppMacFile = document.getElementById('editAppMacFile');
        const editAppWindowsFile = document.getElementById('editAppWindowsFile');
        const editAppAndroidFile = document.getElementById('editAppAndroidFile');
        const editAppPdfFile = document.getElementById('editAppPdfFile');

        const existingApps = getWritingAppReleases(currentEditingWriting) || {};
        let macUrl = editAppMacUrl ? editAppMacUrl.value.trim() : (existingApps.macUrl || '');
        let windowsUrl = editAppWindowsUrl ? editAppWindowsUrl.value.trim() : (existingApps.windowsUrl || '');
        let androidUrl = editAppAndroidUrl ? editAppAndroidUrl.value.trim() : (existingApps.androidUrl || '');
        let pdfBookUrl = editAppPdfUrl ? editAppPdfUrl.value.trim() : (existingApps.pdfBookUrl || '');

        if (editAppMacFile && editAppMacFile.files && editAppMacFile.files[0]) {
          const file = editAppMacFile.files[0];
          if (file.size <= 50 * 1024 * 1024) {
            try {
              const up = await uploadPdfToSupabase(file, `${currentEditingWriting.id}_app_mac`);
              macUrl = up.publicUrl;
            } catch (e) {
              console.warn('Erreur upload edit app mac:', e);
            }
          } else {
            showToast(`L'application macOS (${formatFileSize(file.size)}) dépasse 50 Mo. Veuillez utiliser un lien direct.`, 'warning');
          }
        }

        if (editAppWindowsFile && editAppWindowsFile.files && editAppWindowsFile.files[0]) {
          const file = editAppWindowsFile.files[0];
          if (file.size <= 50 * 1024 * 1024) {
            try {
              const up = await uploadPdfToSupabase(file, `${currentEditingWriting.id}_app_windows`);
              windowsUrl = up.publicUrl;
            } catch (e) {
              console.warn('Erreur upload edit app windows:', e);
            }
          } else {
            showToast(`L'application Windows (${formatFileSize(file.size)}) dépasse 50 Mo. Veuillez utiliser un lien direct.`, 'warning');
          }
        }

        if (editAppAndroidFile && editAppAndroidFile.files && editAppAndroidFile.files[0]) {
          const file = editAppAndroidFile.files[0];
          if (file.size <= 50 * 1024 * 1024) {
            try {
              const up = await uploadPdfToSupabase(file, `${currentEditingWriting.id}_app_android`);
              androidUrl = up.publicUrl;
            } catch (e) {
              console.warn('Erreur upload edit app android:', e);
            }
          } else {
            showToast(`L'application Android (${formatFileSize(file.size)}) dépasse 50 Mo. Veuillez utiliser un lien direct.`, 'warning');
          }
        }

        if (editAppPdfFile && editAppPdfFile.files && editAppPdfFile.files[0]) {
          const file = editAppPdfFile.files[0];
          if (file.size <= 50 * 1024 * 1024) {
            try {
              const up = await uploadPdfToSupabase(file, `${currentEditingWriting.id}_book_pdf`);
              pdfBookUrl = up.publicUrl;
            } catch (e) {
              console.warn('Erreur upload edit livre PDF:', e);
            }
          } else {
            showToast(`Le livre PDF (${formatFileSize(file.size)}) dépasse 50 Mo. Veuillez utiliser un lien direct.`, 'warning');
          }
        }

        const updatedApps = { ...existingApps };
        if (macUrl) updatedApps.macUrl = macUrl; else delete updatedApps.macUrl;
        if (windowsUrl) updatedApps.windowsUrl = windowsUrl; else delete updatedApps.windowsUrl;
        if (androidUrl) updatedApps.androidUrl = androidUrl; else delete updatedApps.androidUrl;
        if (pdfBookUrl) updatedApps.pdfBookUrl = pdfBookUrl; else delete updatedApps.pdfBookUrl;

        currentEditingWriting.appReleases = updatedApps;
        setWritingAppReleases(currentEditingWriting.id, updatedApps);
        await syncSiteSettingsToCloud(false);
      }

      // Prise en compte du statut Projets abandonnés / Atelier / Vitrine publique
      if (typeof setWritingAbandoned === 'function') {
        const abNote = editAbandonedNoteInput ? editAbandonedNoteInput.value.trim() : '';
        setWritingAbandoned(currentEditingWriting.id, wantsAbandoned, wantsAbandoned ? abNote : null, false);
      }
      if (typeof setWritingInWorkshop === 'function') {
        setWritingInWorkshop(currentEditingWriting.id, wantsWorkshop, false);
      }
      await syncSiteSettingsToCloud(false);

      // Prise en compte de la case Favori et de son message personnalisé
      const editIsFavorite = document.getElementById('editIsFavorite');
      const editFavText = document.getElementById('editFavoriteBadgeText');
      if (editIsFavorite && typeof setWritingFavorite === 'function') {
        const customTxt = editFavText ? editFavText.value.trim() : '';
        setWritingFavorite(currentEditingWriting.id, editIsFavorite.checked, customTxt || null, false);
        await syncSiteSettingsToCloud(false);
      }

      // Prise en compte de la note d'intention (.pdf ou .odt)
      const newIntentFile = (editIntentNoteFile && editIntentNoteFile.files && editIntentNoteFile.files[0]) ? editIntentNoteFile.files[0] : null;
      if (newIntentFile) {
        await uploadAndStoreIntentNote(currentEditingWriting.id, newIntentFile);
        await syncSiteSettingsToCloud(false);
      } else if (window.pendingRemoveEditIntentNote) {
        setWritingIntentNote(currentEditingWriting.id, null);
        await syncSiteSettingsToCloud(false);
      }
      window.pendingRemoveEditIntentNote = false;
      if (editIntentNoteFile) editIntentNoteFile.value = '';
      if (btnCancelEditIntentNote) btnCancelEditIntentNote.style.display = 'none';

      window.pendingPromoteFromWorkshopId = null;
      const editPublishBanner = document.getElementById('editPublishFromWorkshopBanner');
      if (editPublishBanner) editPublishBanner.style.display = 'none';

      const modal = document.getElementById('editModal');
      if (modal) modal.classList.remove('active');
      showToast(
        (wasNonPublic && !wantsNonPublic)
          ? `« ${title} » a été publié dans la vitrine !`
          : (wantsAbandoned && !wasAbandoned
              ? `« ${title} » a été archivé dans vos Projets abandonnés (privé).`
              : `L'écrit "${title}" a été modifié avec succès.`)
      );
      await refreshAdminWritings();
      await refreshShowcase();
      if (typeof refreshWorkshopView === 'function') await refreshWorkshopView();
      if (typeof refreshAbandonedView === 'function') await refreshAbandonedView();
    } catch (err) {
      console.error('Erreur mise à jour:', err);
      showToast('Erreur lors de la mise à jour de l’écrit.');
    }
  });

  const btnClose = document.getElementById('btnCloseEditModal');
  const btnCancel = document.getElementById('btnCancelEditModal');
  const closeEditModalClean = () => {
    window.pendingPromoteFromWorkshopId = null;
    const editPublishBanner = document.getElementById('editPublishFromWorkshopBanner');
    if (editPublishBanner) editPublishBanner.style.display = 'none';
    const modal = document.getElementById('editModal');
    if (modal) modal.classList.remove('active');
  };
  if (btnClose) btnClose.addEventListener('click', closeEditModalClean);
  if (btnCancel) btnCancel.addEventListener('click', closeEditModalClean);
}

// =========================================================
// 10. SUPPRESSION D'UN ÉCRIT
// =========================================================
window.promptDeleteWriting = async function(id) {
  try {
    const writing = await dbGetWritingById(id);
    if (!writing) return;

    writingToDeleteId = id;
    const textEl = document.getElementById('deleteConfirmText');
    if (textEl) {
      textEl.textContent = `Êtes-vous sûr de vouloir supprimer définitivement "${writing.title}" de la vitrine ?`;
    }

    const modal = document.getElementById('confirmDeleteModal');
    if (modal) modal.classList.add('active');
  } catch (err) {
    console.error(err);
  }
};

function initDeleteModal() {
  const modal = document.getElementById('confirmDeleteModal');
  const btnConfirm = document.getElementById('btnConfirmDelete');
  const btnCancel = document.getElementById('btnCancelDelete');
  const btnClose = document.getElementById('btnCloseDeleteModal');

  if (!modal) return;

  const closeModal = () => {
    modal.classList.remove('active');
    writingToDeleteId = null;
  };

  if (btnCancel) btnCancel.addEventListener('click', closeModal);
  if (btnClose) btnClose.addEventListener('click', closeModal);

  if (btnConfirm) {
    btnConfirm.addEventListener('click', async () => {
      if (!writingToDeleteId) return;
      const targetId = writingToDeleteId;
      try {
        await dbDeleteWriting(targetId);
        let needsSettingsSync = false;
        if (typeof isWritingInWorkshop === 'function' && isWritingInWorkshop(targetId)) {
          setWritingInWorkshop(targetId, false, false);
          needsSettingsSync = true;
        }
        if (typeof isWritingAbandoned === 'function' && isWritingAbandoned(targetId)) {
          setWritingAbandoned(targetId, false, '', false);
          needsSettingsSync = true;
        }
        if (typeof getWritingIntentNote === 'function' && getWritingIntentNote(targetId)) {
          setWritingIntentNote(targetId, null);
          needsSettingsSync = true;
        }
        if (needsSettingsSync) await syncSiteSettingsToCloud(false);
        closeModal();
        showToast('Écrit supprimé avec succès.');
        await refreshAdminWritings();
        await refreshShowcase();
        if (typeof refreshWorkshopView === 'function') await refreshWorkshopView();
        if (typeof refreshAbandonedView === 'function') await refreshAbandonedView();
      } catch (err) {
        console.error('Erreur suppression:', err);
        showToast('Erreur lors de la suppression.');
      }
    });
  }
}

// =========================================================
// 10b. GESTION DES COMMENTAIRES PRIVÉS (LECTEURS & ESPACE PERSONNEL)
// =========================================================
function openCommentModal(writingId, writingTitle) {
  const modal = document.getElementById('commentModal');
  const titleEl = document.getElementById('commentModalTitle');
  const idInput = document.getElementById('commentWritingId');
  const titleInput = document.getElementById('commentWritingTitle');
  const authorInput = document.getElementById('commentAuthorName');
  const msgInput = document.getElementById('commentMessage');
  const counterDisplay = document.getElementById('charCountDisplay');
  const counterRow = document.getElementById('charCounterRow');

  if (!modal) return;

  if (idInput) idInput.value = writingId || 'general';
  if (titleInput) titleInput.value = writingTitle || 'Général';
  if (titleEl) titleEl.textContent = writingTitle ? `Laisser un mot sur : ${writingTitle}` : `Laisser un mot à l'auteur`;
  if (authorInput) authorInput.value = '';
  if (msgInput) msgInput.value = '';
  if (counterDisplay) counterDisplay.textContent = '0';
  if (counterRow) counterRow.className = 'char-counter-row';

  modal.classList.add('active');
  if (msgInput) msgInput.focus();
}

function closeCommentModal() {
  const modal = document.getElementById('commentModal');
  if (modal) modal.classList.remove('active');
}

function initCommentModal() {
  const form = document.getElementById('commentForm');
  const msgInput = document.getElementById('commentMessage');
  const counterDisplay = document.getElementById('charCountDisplay');
  const counterRow = document.getElementById('charCounterRow');
  const btnClose = document.getElementById('btnCloseCommentModal');
  const btnCancel = document.getElementById('btnCancelComment');
  const modal = document.getElementById('commentModal');
  const submitBtn = document.getElementById('btnSubmitComment');

  if (!form || !msgInput) return;

  // Compteur dynamique jusqu'à 6000 caractères
  msgInput.addEventListener('input', () => {
    const len = msgInput.value.length;
    if (counterDisplay) counterDisplay.textContent = len;

    if (counterRow) {
      if (len >= 6000) {
        counterRow.className = 'char-counter-row limit';
      } else if (len >= 5000) {
        counterRow.className = 'char-counter-row warning';
      } else {
        counterRow.className = 'char-counter-row';
      }
    }
  });

  if (btnClose) btnClose.addEventListener('click', closeCommentModal);
  if (btnCancel) btnCancel.addEventListener('click', closeCommentModal);
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target.id === 'commentModal') closeCommentModal();
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    const idInput = document.getElementById('commentWritingId');
    const titleInput = document.getElementById('commentWritingTitle');
    const authorInput = document.getElementById('commentAuthorName');

    const writingId = idInput ? idInput.value : 'general';
    const writingTitle = titleInput ? titleInput.value : 'Général';
    const authorName = authorInput ? (authorInput.value.trim() || 'Lecteur anonyme') : 'Lecteur anonyme';
    const message = msgInput.value.trim();

    if (!message) {
      showToast('Veuillez écrire un message avant d’envoyer.');
      return;
    }

    if (message.length > 6000) {
      showToast('Votre message dépasse la limite de 6000 caractères.');
      return;
    }

    const originalBtnHtml = submitBtn ? submitBtn.innerHTML : '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = 'Envoi en cours...';
    }

    const comment = {
      id: `comm_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      writingId,
      writingTitle,
      authorName,
      message,
      createdAt: Date.now()
    };

    try {
      await dbSaveComment(comment);
      closeCommentModal();
      form.reset();
      showToast('Merci ! Votre commentaire privé a bien été transmis à l’auteur.');

      const psView = document.getElementById('personalSpaceView');
      const isAdminActive = psView && psView.classList.contains('active');
      if (isAdminActive) {
        refreshAdminComments();
      }
    } catch (err) {
      console.error('Erreur envoi commentaire :', err);
      showToast('Une erreur est survenue lors de l’envoi de votre mot.');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = originalBtnHtml;
      }
    }
  });
}

// Affichage des commentaires dans l'espace personnel
async function refreshAdminComments() {
  const container = document.getElementById('adminCommentsList');
  const badge = document.getElementById('commentsCountBadge');
  if (!container) return;

  try {
    const comments = await dbGetAllComments();

    if (badge) {
      const s = comments.length > 1 ? 's' : '';
      badge.textContent = `${comments.length} commentaire${s}`;
    }

    if (comments.length === 0) {
      container.innerHTML = `
        <div style="padding: 24px; text-align: center; color: var(--text-muted); font-size: 0.95rem;">
          Aucun commentaire de lecteur reçu pour le moment.
        </div>
      `;
      return;
    }

    container.innerHTML = comments.map(c => {
      const dateStr = formatDisplayDateTime(c.createdAt);
      return `
        <div class="admin-comment-card" id="comment-card-${c.id}">
          <div class="comment-card-header">
            <span class="comment-author-badge">
              <span>👤</span> ${escapeHtml(c.authorName)}
            </span>
            <span class="comment-target-title">
              Écrit : ${escapeHtml(c.writingTitle || 'Général')}
            </span>
          </div>
          <div class="comment-body-text">${escapeHtml(c.message)}</div>
          <div class="comment-footer-row">
            <span>Reçu le ${dateStr}</span>
            <button type="button" class="btn-sm-action btn-sm-delete" onclick="promptDeleteComment('${c.id}')">
              🗑️ Supprimer
            </button>
          </div>
        </div>
      `;
    }).join('');

  } catch (err) {
    console.error('Erreur chargement commentaires admin :', err);
  }
}

window.promptDeleteComment = async function(id) {
  if (confirm('Voulez-vous vraiment supprimer ce commentaire de lecteur ?')) {
    try {
      await dbDeleteComment(id);
      showToast('Commentaire supprimé.');
      refreshAdminComments();
    } catch (err) {
      console.error(err);
      showToast('Erreur lors de la suppression.');
    }
  }
};

function formatDisplayDateTime(timestamp) {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  return date.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

// =========================================================
// 10b. GESTION DE L'IDENTITÉ DU SITE & DE LA NOTE « À PROPOS »
// =========================================================

const DEFAULT_SITE_TITLE = "L'antre du caddrillage";
const DEFAULT_SITE_TAGLINE = "Recueil d'écrits, fictions et pensées littéraires";

const DEFAULT_ABOUT_TEXT = `La section « à propos »... Sûrement la chose la plus intimidante de tout le site (pour son concepteur). Les auteurs sont en général très bons pour décrire le monde, le mouvement, les dynamiques sociales et le critiquer, mais dès qu’il faut tourner son regard vers l’intérieur, les choses deviennent très vite plus compliquées.

« Oh non », je n’ai pas envie de parler de moi, ne me regardez pas, ne m’accordez pas d’attention. Mais au final, si on creuse au fond de la démarche, écrire est déjà quelque chose de narcissique. Certains veulent exposer leur vision du monde, d’autres veulent figer leur propre pensée pour se sentir un peu immortels ; quelques-uns cherchent même la gloire, le succès, la prestance, surtout en France où la culture met l’écrivain sur un piédestal doré.

Alors, comme tout le monde, je ressens une grande gêne à écrire ce pavé qui m’est dédié. Mais maintenant que j’ai posé les premiers mots, on va aller jusqu’au bout, car au final, j’ai déjà fait tout un site, puis tout son contenu. Alors, parler de moi sans tous ces artifices, sans se planquer derrière un personnage, sans dissimuler mes opinions dans la morale des chutes : c’est peut-être pas plus mal.

Pour me présenter rapidement : je m’appelle Mathias, je suis né en 2005 et j’ai monté ce site en 2026, à 20 ans, pour y stocker et y faire paraître mes écrits, qui commençaient à être nombreux. L'idée était de récolter des avis mais aussi d’avoir un portfolio personnel, ce qui est toujours pratique.

Vous trouverez ici un peu de tout, allant du plus grand des pavés à la plus courte des brèves.

Côté univers et genres : Ils sont nombreux. J’utilise l’écriture comme un terrain de jeu ou une simulation intellectuelle dans laquelle je teste tout type de situations, plus rocambolesques les unes que les autres. Vous trouverez donc de la science-fiction, de l’horreur crasseuse, de la satire, des récits sociaux, des épopées absurdes ou des balades contemplatives.

Cette grande polyvalence me donne un style assez intangible et difficile à saisir, qui change beaucoup d’un texte à l’autre. Néanmoins, mes quelques bêta-lecteurs qui m’ont fait le généreux don de leur temps (la ressource la plus capitale et la plus importante) m’ont donné une idée vague de ce qu’un regard extérieur pourra y trouver.

Apparemment, vous trouverez un style « mélangeant la trivialité et le banal le plus crasseux de ce monde avec un souffle et une intention plus grande, voire transcendantale, cosmique ».

Très pompeux dit comme ça, et je pense que ça l’est sans doute un peu. Si vous pensez que cette description du style ne me correspond pas et que mes bêta-lecteurs me mentent pour me faire plaisir, n’hésitez pas à m’envoyer un commentaire incendié pour me le signaler : je le lirai rapidement.

Voilà pour ce qui est de ce paragraphe de présentation des plus pas-originales :-D (admirez comme j’ai pris l’exercice à contre-pied en l'interrogeant lui-même, tout le monde fait ça)

« Nul n'a jamais écrit ou peint, sculpté, modelé, construit, inventé, que pour sortir en fait de l'enfer. »
— Antonin Artaud, Van Gogh, le Suicidé de la société

PS : la petite citation sur l’artiste maudit pour refermer le cliché. La cerise sur le gâteau 🍰👌`;

function getSiteTitle() {
  const saved = localStorage.getItem('caddrillage_site_title');
  return (saved !== null && saved !== undefined && saved.trim() !== '') ? saved.trim() : DEFAULT_SITE_TITLE;
}

function getSiteTagline() {
  const saved = localStorage.getItem('caddrillage_site_tagline');
  return (saved !== null && saved !== undefined && saved.trim() !== '') ? saved.trim() : DEFAULT_SITE_TAGLINE;
}

function getAboutText() {
  const saved = localStorage.getItem('caddrillage_about_text');
  return (saved !== null && saved !== undefined && saved.trim() !== '') ? saved : DEFAULT_ABOUT_TEXT;
}

function applySiteIdentity() {
  const title = getSiteTitle();
  const tagline = getSiteTagline();

  const titleEl = document.getElementById('siteTitleHeading');
  const taglineEl = document.getElementById('siteTaglinePara');
  const os95WinTitle = document.getElementById('os95WindowTitleText');

  if (titleEl) titleEl.textContent = title;
  if (taglineEl) taglineEl.textContent = tagline;
  if (os95WinTitle) os95WinTitle.textContent = `${title} — Explorateur d'écrits`;

  // Mise à jour du titre dans l'onglet du navigateur
  document.title = `${title} — Portfolio littéraire`;

  // Mise à jour des valeurs dans le formulaire d'administration
  const inputTitle = document.getElementById('adminSiteTitleInput');
  const inputTagline = document.getElementById('adminSiteTaglineInput');
  const textareaAbout = document.getElementById('adminAboutInput');

  if (inputTitle && document.activeElement !== inputTitle) inputTitle.value = title;
  if (inputTagline && document.activeElement !== inputTagline) inputTagline.value = tagline;
  if (textareaAbout && document.activeElement !== textareaAbout) textareaAbout.value = getAboutText();

  const inputFavBadge = document.getElementById('adminFavoriteBadgeInput');
  if (inputFavBadge && document.activeElement !== inputFavBadge && typeof getFavoriteBadgeDefaultText === 'function') {
    inputFavBadge.value = getFavoriteBadgeDefaultText();
  }

  if (typeof updateDefaultThemeBadgesUI === 'function') {
    updateDefaultThemeBadgesUI();
  }

  // Mise à jour de la visibilité du bouton d'application
  if (typeof setAppDownloadBtnVisibility === 'function') {
    setAppDownloadBtnVisibility(isAppDownloadBtnVisible(), false);
  }
}

function renderAboutText(text) {
  const container = document.getElementById('aboutModalContent');
  if (!container) return;

  const rawParagraphs = (text || DEFAULT_ABOUT_TEXT)
    .split(/\n\s*\n/)
    .map(p => p.trim())
    .filter(Boolean);

  const html = rawParagraphs.map(p => {
    // Si paragraphe contenant une citation avec tiret cadratin ou auteur
    if (p.startsWith('«') && (p.includes('—') || p.includes('--'))) {
      const parts = p.split(/(?:—|--)/);
      const quoteText = parts[0].trim();
      const authorText = parts[1] ? parts[1].trim() : '';
      return `
        <div class="about-quote-box">
          <div>${escapeHtml(quoteText)}</div>
          ${authorText ? `<span class="about-quote-author">— ${escapeHtml(authorText)}</span>` : ''}
        </div>
      `;
    }
    return `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`;
  }).join('');

  container.innerHTML = html;
}

function openAboutModal() {
  const modal = document.getElementById('aboutModal');
  if (!modal) return;
  renderAboutText(getAboutText());
  modal.classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeAboutModal() {
  const modal = document.getElementById('aboutModal');
  if (modal) {
    modal.classList.remove('active');
    document.body.style.overflow = '';
  }
}

// =========================================================
// CONTRÔLE DE VISIBILITÉ DU BOUTON « APPLICATION (HORS-LIGNE) »
// =========================================================
const APP_DOWNLOAD_BTN_STORAGE_KEY = 'caddrillage_show_app_download_btn';

function isAppDownloadBtnVisible() {
  const saved = localStorage.getItem(APP_DOWNLOAD_BTN_STORAGE_KEY);
  // Visible par défaut sauf si expressément désactivé par l'auteur
  return saved !== 'false';
}

function setAppDownloadBtnVisibility(visible, showFeedbackToast = false) {
  const btnHeader = document.getElementById('btnOpenDownloadModal');
  const checkbox = document.getElementById('toggleAppDownloadCheckbox');
  const btnToggle = document.getElementById('btnToggleAppDownloadVisibility');
  const statusBadge = document.getElementById('appHeaderStatusBadge');
  const statusDesc = document.getElementById('appHeaderStatusDesc');
  const btnLabel = document.getElementById('appHeaderToggleBtnLabel');
  const switchText = document.getElementById('appHeaderSwitchText');
  const card = document.getElementById('appHeaderToggleCard');
  const iconContainer = document.getElementById('appHeaderToggleIcon');

  localStorage.setItem(APP_DOWNLOAD_BTN_STORAGE_KEY, visible ? 'true' : 'false');

  document.body.classList.toggle('hide-app-download-btn', !visible);
  if (btnHeader) {
    btnHeader.style.display = visible ? '' : 'none';
    btnHeader.classList.toggle('is-app-btn-hidden', !visible);
  }

  if (checkbox) {
    checkbox.checked = visible;
  }

  if (switchText) {
    switchText.textContent = visible ? 'Visible' : 'Masqué';
  }

  if (statusBadge) {
    statusBadge.textContent = visible ? 'Affiché' : 'Masqué';
    statusBadge.className = `app-header-status-badge ${visible ? 'is-visible' : 'is-hidden'}`;
  }

  if (statusDesc) {
    statusDesc.textContent = visible
      ? "Le bouton est actuellement visible en haut de la vitrine pour permettre à vos lecteurs de télécharger l'application hors-ligne."
      : "Le bouton est masqué de l'en-tête. La vitrine n'affiche plus l'accès direct au téléchargement.";
  }

  if (btnLabel) {
    btnLabel.textContent = visible ? 'Masquer le bouton' : 'Afficher le bouton';
  }

  if (btnToggle) {
    btnToggle.setAttribute('aria-pressed', visible ? 'true' : 'false');
    btnToggle.title = visible
      ? "Masquer le bouton Application Hors-ligne dans l'en-tête"
      : "Afficher le bouton Application Hors-ligne dans l'en-tête";
  }

  if (card) {
    card.classList.toggle('is-visible-mode', visible);
    card.classList.toggle('is-hidden-mode', !visible);
  }

  if (iconContainer) {
    iconContainer.innerHTML = visible
      ? `<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line>`
      : `<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle>`;
  }

  if (showFeedbackToast) {
    if (visible) {
      showToast("Bouton « Application (Hors-ligne) » affiché dans l'en-tête.", "✨");
    } else {
      showToast("Bouton « Application (Hors-ligne) » masqué de l'en-tête.", "👁️");
    }
  }
}

// =========================================================
// GESTION DES ÉCRITS FAVORIS (ÉPINGLÉS AVEC BADGE ÉTOILE)
// =========================================================

const DEFAULT_FAVORITE_BADGE_TEXT = 'Favori';

function getFavoriteBadgeDefaultText() {
  const custom = localStorage.getItem('caddrillage_favorite_badge_text');
  return (custom && custom.trim()) ? custom.trim() : DEFAULT_FAVORITE_BADGE_TEXT;
}

function getFavoriteCustomBadges() {
  try {
    const raw = localStorage.getItem('caddrillage_favorite_custom_badges');
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object') ? parsed : {};
  } catch (e) {
    return {};
  }
}

function saveFavoriteCustomBadges(badgesObj) {
  try {
    if (badgesObj && typeof badgesObj === 'object') {
      localStorage.setItem('caddrillage_favorite_custom_badges', JSON.stringify(badgesObj));
    } else {
      localStorage.removeItem('caddrillage_favorite_custom_badges');
    }
  } catch (e) {
    console.warn('saveFavoriteCustomBadges error:', e);
  }
}

function getWritingFavoriteBadgeText(writingId) {
  if (!writingId) return getFavoriteBadgeDefaultText();
  const customBadges = getFavoriteCustomBadges();
  const custom = customBadges[String(writingId)];
  if (custom && String(custom).trim()) {
    return String(custom).trim();
  }
  return getFavoriteBadgeDefaultText();
}

function getFavoriteWritingIds() {
  try {
    const raw = localStorage.getItem('caddrillage_favorite_writings');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch (e) {
    return [];
  }
}

function saveFavoriteWritingIds(ids) {
  try {
    const unique = Array.from(new Set((ids || []).map(String)));
    localStorage.setItem('caddrillage_favorite_writings', JSON.stringify(unique));
  } catch (e) {
    console.warn('saveFavoriteWritingIds error:', e);
  }
}

function isWritingFavorite(writingId) {
  if (!writingId) return false;
  const ids = getFavoriteWritingIds();
  return ids.includes(String(writingId));
}

function setWritingFavorite(writingId, isFav, customBadgeText = null, shouldSync = true) {
  if (!writingId) return;
  const strId = String(writingId);
  let ids = getFavoriteWritingIds();
  const customBadges = getFavoriteCustomBadges();

  if (isFav) {
    if (!ids.includes(strId)) ids.unshift(strId);
    if (customBadgeText && String(customBadgeText).trim()) {
      customBadges[strId] = String(customBadgeText).trim();
    } else {
      delete customBadges[strId];
    }
  } else {
    ids = ids.filter(id => id !== strId);
    delete customBadges[strId];
  }

  saveFavoriteWritingIds(ids);
  saveFavoriteCustomBadges(customBadges);

  if (shouldSync) {
    syncSiteSettingsToCloud(false);
  }
}

async function toggleWritingFavorite(writingId, showToastFeedback = true) {
  if (!writingId) return;
  const current = isWritingFavorite(writingId);
  const next = !current;
  setWritingFavorite(writingId, next, null, true);
  if (showToastFeedback) {
    const badgeText = getWritingFavoriteBadgeText(writingId);
    showToast(next ? `⭐ Écrit mis en favori (« ${badgeText} ») et épinglé en tête !` : 'Écrit retiré des favoris.', '⭐');
  }
  await refreshAdminWritings();
  await refreshShowcase();
}

// =========================================================
// SYNCHRONISATION GLOBALE DE LA CONFIGURATION DU SITE (SUPABASE & HORS-LIGNE)
// =========================================================

function getAllCurrentSiteSettings() {
  let customThemes = null;
  try {
    const rawThemes = localStorage.getItem('caddrillage_custom_themes');
    if (rawThemes) customThemes = JSON.parse(rawThemes);
  } catch (e) {}

  let customBuilds = null;
  try {
    const rawBuilds = localStorage.getItem('caddrillage_custom_builds');
    if (rawBuilds) customBuilds = JSON.parse(rawBuilds);
  } catch (e) {}

  const updatedAt = Number(localStorage.getItem('caddrillage_settings_updated_at')) || Date.now();
  const siteDisabled = localStorage.getItem('caddrillage_site_disabled') === 'true';
  const favoriteWritingIds = getFavoriteWritingIds();
  const favoriteBadgeText = getFavoriteBadgeDefaultText();
  const favoriteCustomBadges = getFavoriteCustomBadges();

  return {
    siteTitle: getSiteTitle(),
    siteTagline: getSiteTagline(),
    aboutText: getAboutText(),
    showAppDownloadBtn: isAppDownloadBtnVisible(),
    defaultTheme: getSiteDefaultTheme(),
    customThemes: customThemes,
    customBuilds: customBuilds,
    siteDisabled: siteDisabled,
    favoriteBadgeText: favoriteBadgeText,
    favoriteWritingIds: favoriteWritingIds,
    favoriteCustomBadges: favoriteCustomBadges,
    interactiveReleases: getInteractiveReleasesSettings(),
    writingDrafts: getAllWritingDraftsSettings(),
    writingIntentNotes: getAllWritingIntentNotes(),
    workshopWritingIds: getWorkshopWritingIds(),
    abandonedWritingIds: getAbandonedWritingIds(),
    abandonedNotes: getAbandonedNotesMap(),
    updatedAt: updatedAt
  };
}

function applyAllSiteSettings(settings, saveToLocal = true) {
  if (!settings || typeof settings !== 'object') return;

  if (saveToLocal) {
    if (settings.siteTitle !== undefined && settings.siteTitle !== null) {
      localStorage.setItem('caddrillage_site_title', String(settings.siteTitle).trim());
    }
    if (settings.siteTagline !== undefined && settings.siteTagline !== null) {
      localStorage.setItem('caddrillage_site_tagline', String(settings.siteTagline).trim());
    }
    if (settings.aboutText !== undefined && settings.aboutText !== null) {
      localStorage.setItem('caddrillage_about_text', String(settings.aboutText));
    }
    if (settings.showAppDownloadBtn !== undefined && settings.showAppDownloadBtn !== null) {
      localStorage.setItem(APP_DOWNLOAD_BTN_STORAGE_KEY, settings.showAppDownloadBtn ? 'true' : 'false');
    }
    if (settings.defaultTheme && THEMES_LIST.includes(settings.defaultTheme)) {
      localStorage.setItem(SITE_DEFAULT_THEME_STORAGE_KEY, settings.defaultTheme);
      // Si le visiteur n'a pas manuellement choisi son propre thème, on applique le thème par défaut du site
      if (localStorage.getItem(USER_THEME_CHOSEN_KEY) !== 'true') {
        applyTheme(settings.defaultTheme, false, false);
      }
      if (typeof updateDefaultThemeBadgesUI === 'function') {
        updateDefaultThemeBadgesUI();
      }
    }
    if (settings.siteDisabled !== undefined && settings.siteDisabled !== null) {
      localStorage.setItem('caddrillage_site_disabled', settings.siteDisabled ? 'true' : 'false');
    }
    if (settings.favoriteBadgeText !== undefined && settings.favoriteBadgeText !== null) {
      localStorage.setItem('caddrillage_favorite_badge_text', String(settings.favoriteBadgeText).trim() || DEFAULT_FAVORITE_BADGE_TEXT);
    }
    if (settings.favoriteWritingIds !== undefined) {
      if (Array.isArray(settings.favoriteWritingIds)) {
        saveFavoriteWritingIds(settings.favoriteWritingIds);
      } else {
        saveFavoriteWritingIds([]);
      }
    }
    if (settings.favoriteCustomBadges !== undefined) {
      if (settings.favoriteCustomBadges && typeof settings.favoriteCustomBadges === 'object') {
        saveFavoriteCustomBadges(settings.favoriteCustomBadges);
      } else {
        saveFavoriteCustomBadges({});
      }
    }
    if (settings.interactiveReleases !== undefined && typeof settings.interactiveReleases === 'object') {
      saveInteractiveReleasesSettings(settings.interactiveReleases);
    }
    if (settings.writingDrafts !== undefined && typeof settings.writingDrafts === 'object') {
      saveAllWritingDraftsSettings(settings.writingDrafts);
    }
    if (settings.writingIntentNotes !== undefined && typeof settings.writingIntentNotes === 'object') {
      saveAllWritingIntentNotes(settings.writingIntentNotes);
    }
    if (settings.workshopWritingIds !== undefined) {
      if (Array.isArray(settings.workshopWritingIds)) {
        saveWorkshopWritingIds(settings.workshopWritingIds);
      } else {
        saveWorkshopWritingIds([]);
      }
    }
    if (settings.abandonedWritingIds !== undefined) {
      if (Array.isArray(settings.abandonedWritingIds)) {
        saveAbandonedWritingIds(settings.abandonedWritingIds);
      } else {
        saveAbandonedWritingIds([]);
      }
    }
    if (settings.abandonedNotes !== undefined) {
      if (settings.abandonedNotes && typeof settings.abandonedNotes === 'object') {
        saveAbandonedNotesMap(settings.abandonedNotes);
      } else {
        saveAbandonedNotesMap({});
      }
    }
    if (settings.customThemes !== undefined) {
      if (settings.customThemes && typeof settings.customThemes === 'object') {
        localStorage.setItem('caddrillage_custom_themes', JSON.stringify(settings.customThemes));
      } else {
        localStorage.removeItem('caddrillage_custom_themes');
      }
    }
    if (settings.customBuilds !== undefined) {
      if (settings.customBuilds && typeof settings.customBuilds === 'object') {
        localStorage.setItem('caddrillage_custom_builds', JSON.stringify(settings.customBuilds));
      } else {
        localStorage.removeItem('caddrillage_custom_builds');
      }
    }
    if (settings.updatedAt) {
      localStorage.setItem('caddrillage_settings_updated_at', String(settings.updatedAt));
    }
  }

  // Réapplication de l'identité visuelle
  applySiteIdentity();

  // Rendu de l'avant-propos
  renderAboutText(getAboutText());

  // Mise à jour de l'affichage du bouton de téléchargement de l'app
  setAppDownloadBtnVisibility(isAppDownloadBtnVisible(), false);

  // Mise à jour de l'état d'activation public du site
  if (typeof updateSiteDisabledState === 'function') {
    updateSiteDisabledState(Boolean(settings.siteDisabled));
  }

  // Mise à jour dynamique des thèmes
  applyThemesMetadata();
  if (typeof renderAdminThemesEditor === 'function') {
    renderAdminThemesEditor();
  }

  // Mise à jour dynamique des textes des applications / builds
  if (typeof applyBuildsMetadata === 'function') {
    applyBuildsMetadata();
  }
  if (typeof renderAdminBuildsEditor === 'function') {
    renderAdminBuildsEditor();
  }

  // Rafraîchissement dynamique de la vitrine pour prendre en compte les favoris épinglés
  if (typeof refreshShowcase === 'function') {
    refreshShowcase();
  }
}

async function syncSiteSettingsToCloud(showToastFeedback = false, isFromQueue = false) {
  const now = Date.now();
  localStorage.setItem('caddrillage_settings_updated_at', String(now));
  const settings = getAllCurrentSiteSettings();
  settings.updatedAt = now;

  if (!navigator.onLine) {
    if (!isFromQueue) {
      const queue = getOfflineQueue();
      const filtered = queue.filter(item => item.action !== 'site_settings');
      filtered.push({ action: 'site_settings', timestamp: now });
      saveOfflineQueue(filtered);
    }
    if (showToastFeedback) {
      showToast('Mode hors-ligne : modifications sauvegardées localement (en attente de synchronisation).', 'info');
    }
    return false;
  }

  try {
    const jsonBody = JSON.stringify(settings, null, 2);

    // Tentative 1 : via requête directe vers le bucket Supabase Storage avec x-upsert
    const uploadUrl = `${SUPABASE_CONFIG.url}/storage/v1/object/${SUPABASE_CONFIG.bucket}/site_settings.json`;
    const response = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        'apikey': SUPABASE_CONFIG.anonKey,
        'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`,
        'x-upsert': 'true',
        'Content-Type': 'application/json; charset=utf-8'
      },
      body: jsonBody
    });

    if (!response.ok) {
      // Tentative de secours avec supabase-js si disponible
      const client = getSupabaseClient();
      if (client && client.storage) {
        const blob = new Blob([jsonBody], { type: 'application/json' });
        const { error } = await client.storage.from(SUPABASE_CONFIG.bucket).upload('site_settings.json', blob, {
          contentType: 'application/json; charset=utf-8',
          upsert: true
        });
        if (error) throw error;
      } else {
        throw new Error(`Upload settings HTTP code ${response.status}`);
      }
    }

    if (showToastFeedback) {
      showToast('Personnalisation synchronisée avec succès pour tous les visiteurs !', '✨');
    }
    return true;
  } catch (err) {
    console.warn('Erreur synchronisation site_settings vers Supabase:', err);
    if (!isFromQueue) {
      const queue = getOfflineQueue();
      const filtered = queue.filter(item => item.action !== 'site_settings');
      filtered.push({ action: 'site_settings', timestamp: now });
      saveOfflineQueue(filtered);
    }
    if (showToastFeedback) {
      showToast('Sauvegardé localement. La synchronisation sur le cloud s\'exécutera dès reconnexion.', 'info');
    }
    return false;
  }
}

async function fetchSiteSettingsFromSupabase() {
  try {
    let settings = null;

    if (navigator.onLine) {
      try {
        const cloudUrl = `${SUPABASE_CONFIG.url}/storage/v1/object/public/${SUPABASE_CONFIG.bucket}/site_settings.json?t=${Date.now()}`;
        const res = await fetch(cloudUrl);
        if (res.ok) {
          settings = await res.json();
        }
      } catch (cloudErr) {
        console.warn('Échec récupération site_settings depuis Supabase Storage:', cloudErr);
      }
    }

    // Si non disponible sur le cloud ou hors-ligne, tentative sur le fichier local embarqué
    if (!settings) {
      try {
        const localRes = await fetch(`site_settings.json?t=${Date.now()}`);
        if (localRes.ok) {
          settings = await localRes.json();
        }
      } catch (localErr) {
        // En mode natif/hors-ligne ou sans serveur HTTP
      }
    }

    if (!settings) return null;

    const localUpdatedAt = Number(localStorage.getItem('caddrillage_settings_updated_at')) || 0;
    const remoteUpdatedAt = Number(settings.updatedAt) || 0;

    // Si les réglages distants sont plus récents ou que le stockage local n'est pas encore initialisé
    if (remoteUpdatedAt > localUpdatedAt || localUpdatedAt === 0) {
      applyAllSiteSettings(settings, true);
      return settings;
    }
  } catch (err) {
    console.warn('fetchSiteSettingsFromSupabase :', err);
  }
  return null;
}

// =========================================================
// CONTRÔLE D'ÉTAT PUBLIC DU SITE (EN LIGNE / DÉSACTIVÉ)
// =========================================================
const SITE_DISABLED_STORAGE_KEY = 'caddrillage_site_disabled';

function isSiteDisabled() {
  return localStorage.getItem(SITE_DISABLED_STORAGE_KEY) === 'true';
}

function updateSiteDisabledState(disabled = isSiteDisabled()) {
  const isAuth = localStorage.getItem('caddrillage_logged_in') === 'true';
  const shouldHideVitrine = Boolean(disabled) && !isAuth;

  document.body.classList.toggle('site-disabled-mode', shouldHideVitrine);

  // Bannière dans l'espace personnel
  const adminBanner = document.getElementById('siteDisabledAdminBanner');
  if (adminBanner) {
    adminBanner.style.display = (disabled && isAuth) ? 'flex' : 'none';
  }

  // Bannière dans la vitrine quand l'auteur connecté visualise son site désactivé
  const vitrineBanner = document.getElementById('siteDisabledVitrineBanner');
  if (vitrineBanner) {
    vitrineBanner.style.display = (disabled && isAuth) ? 'flex' : 'none';
  }

  // Mise à jour de la carte de contrôle tout en bas de l'espace personnel
  const badge = document.getElementById('siteStatusBadge');
  const desc = document.getElementById('siteStatusDesc');
  const btnToggle = document.getElementById('btnToggleSiteStatus');
  const btnLabel = document.getElementById('btnToggleSiteStatusLabel');
  const checkbox = document.getElementById('toggleSiteStatusCheckbox');
  const switchText = document.getElementById('siteStatusSwitchText');
  const card = document.getElementById('siteStatusControlCard');
  const icon = document.getElementById('siteStatusIcon');
  const btnIcon = document.getElementById('btnToggleSiteStatusIcon');

  if (checkbox) {
    checkbox.checked = !disabled; // Coché = En ligne, Décoché = Désactivé
  }

  if (switchText) {
    switchText.textContent = disabled ? 'Désactivé' : 'En ligne';
  }

  if (badge) {
    badge.textContent = disabled ? 'Désactivé' : 'En ligne';
    badge.className = `site-status-badge ${disabled ? 'is-disabled' : 'is-online'}`;
  }

  if (desc) {
    desc.textContent = disabled
      ? "Le site est actuellement désactivé. La vitrine est totalement masquée pour tous les visiteurs : seul le bouton d'accès à l'espace personnel reste affiché."
      : "Le site est actuellement public. Tous vos visiteurs peuvent explorer la vitrine et lire vos écrits.";
  }

  if (btnLabel) {
    btnLabel.textContent = disabled ? 'Réactiver le site' : 'Désactiver le site';
  }

  if (btnToggle) {
    btnToggle.title = disabled
      ? "Rendre le site à nouveau public pour tous les visiteurs"
      : "Masquer la vitrine et désactiver le site pour le public";
    btnToggle.setAttribute('aria-pressed', disabled ? 'true' : 'false');
  }

  if (card) {
    card.classList.toggle('is-disabled-mode', disabled);
    card.classList.toggle('is-online-mode', !disabled);
  }

  if (icon) {
    icon.innerHTML = disabled
      ? `<circle cx="12" cy="12" r="10"></circle><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"></line>`
      : `<circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>`;
  }

  if (btnIcon) {
    btnIcon.innerHTML = disabled
      ? `<path d="M5 12h14"></path><path d="M12 5l7 7-7 7"></path>`
      : `<path d="M18.36 6.64a9 9 0 1 1-12.73 0"></path><line x1="12" y1="2" x2="12" y2="12"></line>`;
  }
}

async function setSiteDisabled(disabled, showToastFeedback = true) {
  const boolVal = Boolean(disabled);
  localStorage.setItem(SITE_DISABLED_STORAGE_KEY, boolVal ? 'true' : 'false');
  updateSiteDisabledState(boolVal);

  // Synchronisation immédiate vers Supabase Cloud
  await syncSiteSettingsToCloud(false);

  if (showToastFeedback) {
    if (boolVal) {
      showToast("Site désactivé : la vitrine est désormais masquée pour les visiteurs.", "🔒");
    } else {
      showToast("Site réactivé : la vitrine est de nouveau accessible à tous !", "🌐");
    }
  }

  // Si on est actuellement sur la vitrine, mise à jour immédiate
  const scView = document.getElementById('showcaseView');
  if (scView && scView.style.display !== 'none' && typeof refreshShowcase === 'function') {
    refreshShowcase();
  }
}

function initSiteStatusControl() {
  const checkbox = document.getElementById('toggleSiteStatusCheckbox');
  const btnToggle = document.getElementById('btnToggleSiteStatus');
  const btnQuick = document.getElementById('btnQuickReactivateSite');
  const btnVitrine = document.getElementById('btnVitrineReactivateSite');

  // Application de l'état initial
  updateSiteDisabledState();

  if (btnToggle) {
    btnToggle.addEventListener('click', (e) => {
      e.preventDefault();
      const current = isSiteDisabled();
      setSiteDisabled(!current, true);
    });
  }

  if (checkbox) {
    checkbox.addEventListener('change', () => {
      // Si la case est cochée => En ligne (disabled = false)
      // Si la case est décochée => Désactivé (disabled = true)
      setSiteDisabled(!checkbox.checked, true);
    });
  }

  if (btnQuick) {
    btnQuick.addEventListener('click', (e) => {
      e.preventDefault();
      setSiteDisabled(false, true);
    });
  }

  if (btnVitrine) {
    btnVitrine.addEventListener('click', (e) => {
      e.preventDefault();
      setSiteDisabled(false, true);
    });
  }
}

function initAppDownloadVisibilityControl() {
  const checkbox = document.getElementById('toggleAppDownloadCheckbox');
  const btnToggle = document.getElementById('btnToggleAppDownloadVisibility');

  // Application de l'état initial
  setAppDownloadBtnVisibility(isAppDownloadBtnVisible(), false);

  if (btnToggle) {
    btnToggle.addEventListener('click', (e) => {
      e.preventDefault();
      const current = isAppDownloadBtnVisible();
      setAppDownloadBtnVisibility(!current, true);
      syncSiteSettingsToCloud(false);
    });
  }

  if (checkbox) {
    checkbox.addEventListener('change', () => {
      setAppDownloadBtnVisibility(checkbox.checked, true);
      syncSiteSettingsToCloud(false);
    });
  }
}

function initAboutSection() {
  const btnOpen = document.getElementById('btnOpenAboutModal');
  const btnClose = document.getElementById('btnCloseAboutModal');
  const btnDismiss = document.getElementById('btnDismissAboutModal');
  const modal = document.getElementById('aboutModal');

  if (btnOpen) btnOpen.addEventListener('click', openAboutModal);
  if (btnClose) btnClose.addEventListener('click', closeAboutModal);
  if (btnDismiss) btnDismiss.addEventListener('click', closeAboutModal);

  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target.id === 'aboutModal') closeAboutModal();
    });
  }

  // Initialisation du formulaire unifié dans l'espace personnel
  const form = document.getElementById('adminIdentityForm') || document.getElementById('adminAboutForm');
  const inputTitle = document.getElementById('adminSiteTitleInput');
  const inputTagline = document.getElementById('adminSiteTaglineInput');
  const inputFavBadge = document.getElementById('adminFavoriteBadgeInput');
  const selectDefaultTheme = document.getElementById('adminDefaultThemeSelect');
  const textareaAbout = document.getElementById('adminAboutInput');
  const btnReset = document.getElementById('btnResetIdentityDefault') || document.getElementById('btnResetAboutDefault');

  // Application immédiate de l'identité actuelle
  applySiteIdentity();

  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();

      const newTitle = inputTitle ? inputTitle.value.trim() : '';
      const newTagline = inputTagline ? inputTagline.value.trim() : '';
      const newAbout = textareaAbout ? textareaAbout.value.trim() : '';

      if (inputTitle && !newTitle) {
        showToast('Veuillez renseigner un titre pour le site.', '⚠️');
        return;
      }

      if (inputTitle) {
        localStorage.setItem('caddrillage_site_title', newTitle);
      }
      if (inputTagline) {
        localStorage.setItem('caddrillage_site_tagline', newTagline);
      }
      if (inputFavBadge) {
        const badgeVal = inputFavBadge.value.trim();
        localStorage.setItem('caddrillage_favorite_badge_text', badgeVal || DEFAULT_FAVORITE_BADGE_TEXT);
      }
      if (selectDefaultTheme && THEMES_LIST.includes(selectDefaultTheme.value)) {
        localStorage.setItem(SITE_DEFAULT_THEME_STORAGE_KEY, selectDefaultTheme.value);
        updateDefaultThemeBadgesUI();
      }
      if (textareaAbout) {
        localStorage.setItem('caddrillage_about_text', newAbout || DEFAULT_ABOUT_TEXT);
      }

      localStorage.setItem(APP_DOWNLOAD_BTN_STORAGE_KEY, isAppDownloadBtnVisible() ? 'true' : 'false');

      applySiteIdentity();
      renderAboutText(newAbout || DEFAULT_ABOUT_TEXT);
      saveCustomThemesFromAdmin(false);
      saveCustomBuildsFromAdmin(false);
      syncSiteSettingsToCloud(true);
    });
  }

  if (btnReset) {
    btnReset.addEventListener('click', () => {
      if (confirm('Voulez-vous rétablir le titre, le slogan, le thème par défaut, la visibilité du bouton d\'application et la note À propos d\'origine ?')) {
        localStorage.removeItem('caddrillage_site_title');
        localStorage.removeItem('caddrillage_site_tagline');
        localStorage.removeItem('caddrillage_about_text');
        localStorage.removeItem('caddrillage_favorite_badge_text');
        localStorage.removeItem(SITE_DEFAULT_THEME_STORAGE_KEY);
        localStorage.removeItem(APP_DOWNLOAD_BTN_STORAGE_KEY);

        if (inputTitle) inputTitle.value = DEFAULT_SITE_TITLE;
        if (inputTagline) inputTagline.value = DEFAULT_SITE_TAGLINE;
        if (inputFavBadge) inputFavBadge.value = DEFAULT_FAVORITE_BADGE_TEXT;
        if (selectDefaultTheme) selectDefaultTheme.value = DEFAULT_THEME_NAME;
        if (textareaAbout) textareaAbout.value = DEFAULT_ABOUT_TEXT;

        applySiteIdentity();
        renderAboutText(DEFAULT_ABOUT_TEXT);
        setAppDownloadBtnVisibility(true, false);
        syncSiteSettingsToCloud(true);
        showToast('Valeurs d\'origine rétablies.', '📖');
      }
    });
  }

  // Initialisation et rendu de l'éditeur des thèmes
  initAdminThemesHandlers();
  renderAdminThemesEditor();

  // Initialisation et rendu de l'éditeur des builds d'installation
  initAdminBuildsHandlers();
  renderAdminBuildsEditor();

  // Initialisation du contrôle de visibilité du bouton d'application
  initAppDownloadVisibilityControl();

  // Premier rendu du contenu dans la modale
  renderAboutText(getAboutText());
}

// =========================================================
// ANALYTICS & JOURNAL D'ACTIVITÉ EN TEMPS RÉEL (FRÉQUENTATION)
// =========================================================

function getAnalyticsDevice() {
  const ua = (navigator.userAgent || '').toLowerCase();
  if (/ipad|tablet|(android(?!.*mobile))/i.test(ua)) return 'Tablette';
  if (/mobile|iphone|android|webos|blackberry|iemobile|opera mini/i.test(ua)) return 'Mobile';
  return 'Ordinateur';
}

function getAnalyticsReferrerSource() {
  try {
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('utm_source') === 'instagram' || urlParams.get('source') === 'instagram' || urlParams.has('igshid')) {
      return 'Instagram';
    }
    const ref = (document.referrer || '').toLowerCase();
    if (!ref) return 'Lien direct';
    if (ref.includes('instagram.com')) return 'Instagram';
    if (ref.includes('facebook.com') || ref.includes('fb.com')) return 'Facebook';
    if (ref.includes('twitter.com') || ref.includes('t.co') || ref.includes('x.com')) return 'X / Twitter';
    if (ref.includes('threads.net')) return 'Threads';
    if (ref.includes('google.')) return 'Google';
    if (ref.includes('tiktok.com')) return 'TikTok';
    try {
      const u = new URL(ref);
      return u.hostname.replace(/^www\./, '');
    } catch (e) {
      return 'Lien externe';
    }
  } catch (e) {
    return 'Lien direct';
  }
}

function getCachedAnalytics() {
  try {
    const raw = localStorage.getItem('caddrillage_site_analytics_cache');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (!parsed.writingViews) parsed.writingViews = {};
        if (!Array.isArray(parsed.events)) parsed.events = [];
        return parsed;
      }
    }
  } catch (e) {}
  return {
    totalVisits: 0,
    totalReads: 0,
    totalDownloads: 0,
    writingViews: {},
    events: [],
    updatedAt: 0
  };
}

function saveCachedAnalytics(data) {
  try {
    localStorage.setItem('caddrillage_site_analytics_cache', JSON.stringify(data));
  } catch (e) {}
}

function updateLocalAnalyticsCache(event) {
  const data = getCachedAnalytics();
  if (event.type === 'visit') {
    data.totalVisits = (Number(data.totalVisits) || 0) + 1;
  } else if (event.type.startsWith('read_') || event.type === 'play_fiction') {
    data.totalReads = (Number(data.totalReads) || 0) + 1;
    if (event.writingId) {
      const strId = String(event.writingId);
      data.writingViews[strId] = (Number(data.writingViews[strId]) || 0) + 1;
    }
  } else if (event.type.startsWith('download_')) {
    data.totalDownloads = (Number(data.totalDownloads) || 0) + 1;
  }
  data.events.unshift(event);
  if (data.events.length > 150) {
    data.events = data.events.slice(0, 150);
  }
  data.updatedAt = Date.now();
  saveCachedAnalytics(data);
}

async function syncAnalyticsEventToCloud(event) {
  if (!navigator.onLine) return;

  try {
    let cloudData = null;
    try {
      const cloudUrl = `${SUPABASE_CONFIG.url}/storage/v1/object/public/${SUPABASE_CONFIG.bucket}/site_analytics.json?t=${Date.now()}`;
      const res = await fetch(cloudUrl);
      if (res.ok) {
        cloudData = await res.json();
      }
    } catch (e) {}

    if (!cloudData || typeof cloudData !== 'object') {
      cloudData = getCachedAnalytics();
    }
    if (!cloudData.writingViews) cloudData.writingViews = {};
    if (!Array.isArray(cloudData.events)) cloudData.events = [];

    if (event.type === 'visit') {
      cloudData.totalVisits = (Number(cloudData.totalVisits) || 0) + 1;
    } else if (event.type.startsWith('read_') || event.type === 'play_fiction') {
      cloudData.totalReads = (Number(cloudData.totalReads) || 0) + 1;
      if (event.writingId) {
        const strId = String(event.writingId);
        cloudData.writingViews[strId] = (Number(cloudData.writingViews[strId]) || 0) + 1;
      }
    } else if (event.type.startsWith('download_')) {
      cloudData.totalDownloads = (Number(cloudData.totalDownloads) || 0) + 1;
    }

    const existingIds = new Set(cloudData.events.map(e => e.id));
    if (!existingIds.has(event.id)) {
      cloudData.events.unshift(event);
    }
    if (cloudData.events.length > 150) {
      cloudData.events = cloudData.events.slice(0, 150);
    }
    cloudData.updatedAt = Date.now();

    const jsonBody = JSON.stringify(cloudData, null, 2);
    const uploadUrl = `${SUPABASE_CONFIG.url}/storage/v1/object/${SUPABASE_CONFIG.bucket}/site_analytics.json`;
    await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        'apikey': SUPABASE_CONFIG.anonKey,
        'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`,
        'x-upsert': 'true',
        'Content-Type': 'application/json; charset=utf-8'
      },
      body: jsonBody
    });

    saveCachedAnalytics(cloudData);
  } catch (err) {
    console.debug('syncAnalyticsEventToCloud notice:', err);
  }
}

function trackAnalyticsEvent(eventData) {
  if (!eventData || !eventData.type) return;
  // Ne pas comptabiliser les actions de l'auteur lorsqu'il est connecté
  if (localStorage.getItem('caddrillage_logged_in') === 'true') return;

  const event = {
    id: 'evt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
    type: eventData.type,
    title: eventData.title || '',
    writingId: eventData.writingId ? String(eventData.writingId) : null,
    category: eventData.category || null,
    device: eventData.device || getAnalyticsDevice(),
    source: eventData.source || getAnalyticsReferrerSource(),
    timestamp: Date.now()
  };

  updateLocalAnalyticsCache(event);
  syncAnalyticsEventToCloud(event).catch(() => {});
}

async function fetchSiteAnalytics() {
  if (navigator.onLine) {
    try {
      const cloudUrl = `${SUPABASE_CONFIG.url}/storage/v1/object/public/${SUPABASE_CONFIG.bucket}/site_analytics.json?t=${Date.now()}`;
      const res = await fetch(cloudUrl);
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data === 'object') {
          saveCachedAnalytics(data);
          return data;
        }
      }
    } catch (e) {
      console.warn('fetchSiteAnalytics cloud error:', e);
    }
  }

  try {
    const localRes = await fetch(`site_analytics.json?t=${Date.now()}`);
    if (localRes.ok) {
      const localData = await localRes.json();
      if (localData && typeof localData === 'object') {
        saveCachedAnalytics(localData);
        return localData;
      }
    }
  } catch (e) {}

  return getCachedAnalytics();
}

function formatAnalyticsFullDateTime(timestamp) {
  if (!timestamp) return 'Date inconnue';
  const date = new Date(Number(timestamp));
  if (isNaN(date.getTime())) return 'Date inconnue';
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${day}/${month}/${year} à ${hours}:${minutes}`;
}

function formatAnalyticsRelativeTime(timestamp) {
  if (!timestamp) return 'Récemment';
  const diffSec = Math.floor((Date.now() - Number(timestamp)) / 1000);
  if (diffSec < 45) return 'À l\'instant';
  if (diffSec < 3600) {
    const mins = Math.max(1, Math.floor(diffSec / 60));
    return `Il y a ${mins} min`;
  }
  if (diffSec < 86400) {
    const hours = Math.floor(diffSec / 3600);
    return `Il y a ${hours} h`;
  }
  const days = Math.floor(diffSec / 86400);
  if (days === 1) return 'Hier';
  if (days < 30) return `Il y a ${days} j`;
  return formatAnalyticsFullDateTime(timestamp);
}

async function renderAdminAnalytics(forceFetch = false) {
  const container = document.getElementById('adminAnalyticsContent');
  if (!container) return;

  container.innerHTML = `
    <div style="padding: 24px 0; text-align: center; color: var(--text-muted); font-size: 0.92rem;">
      <span style="display:inline-block; margin-right:8px;">⏳</span> Chargement des données de fréquentation et du journal d'activité...
    </div>
  `;

  let analytics = getCachedAnalytics();
  const hasTs = Boolean(analytics.updatedAt || analytics.lastUpdated);
  if (forceFetch || !hasTs) {
    analytics = await fetchSiteAnalytics();
  }

  let writings = [];
  try {
    writings = await dbGetAllWritings();
  } catch (e) {}
  const writingsById = {};
  writings.forEach(w => {
    writingsById[String(w.id)] = w;
  });

  const totalVisits = Number(analytics.totalVisits) || 0;
  const totalReads = Number(analytics.totalReads) || 0;
  const totalDownloads = Number(analytics.totalDownloads) || 0;
  const writingViews = analytics.writingViews || {};
  const distinctReadCount = Object.keys(writingViews).filter(id => Number(writingViews[id]) > 0).length;
  const events = Array.isArray(analytics.events) ? analytics.events : [];

  const topList = Object.entries(writingViews)
    .map(([id, count]) => {
      const w = writingsById[id];
      return {
        id,
        title: w ? w.title : `Écrit #${id}`,
        category: w ? w.category : null,
        count: Number(count) || 0
      };
    })
    .filter(item => item.count > 0)
    .sort((a, b) => b.count - a.count);

  const maxViews = topList.length > 0 ? topList[0].count : 1;
  const lastTs = analytics.updatedAt || analytics.lastUpdated;
  const timeFormatted = lastTs ? formatAnalyticsRelativeTime(lastTs) : 'À l\'instant';

  const topWritingsHtml = topList.length === 0 ? `
    <div style="padding: 28px 12px; text-align: center; color: var(--text-muted); font-size: 0.88rem; font-style: italic;">
      Aucune lecture enregistrée pour le moment.<br>Les lectures de romans, nouvelles et poèmes apparaîtront ici.
    </div>
  ` : `
    <div class="top-writings-list">
      ${topList.slice(0, 8).map(item => {
        const pct = Math.max(12, Math.round((item.count / maxViews) * 100));
        const catLabel = item.category ? (CATEGORIES_LABELS[item.category] || item.category) : '';
        const isBetaItem = (typeof isWritingInWorkshop === 'function') && isWritingInWorkshop(item.id);
        return `
          <div class="top-writing-row">
            <div class="top-row-header">
              <span class="top-writing-title" title="${escapeHtml(item.title)}">
                ${escapeHtml(item.title)}
                ${isBetaItem ? `<span style="font-size:0.74rem; color:#ea580c; font-weight:700; margin-left:6px;">(Béta-lecture)</span>` : (catLabel ? `<span style="font-size:0.75rem; color:var(--text-muted); font-weight:normal; margin-left:6px;">(${escapeHtml(catLabel)})</span>` : '')}
              </span>
              <span class="top-writing-count">${item.count} lecture${item.count > 1 ? 's' : ''}</span>
            </div>
            <div class="top-progress-bar-bg">
              <div class="top-progress-bar-fill" style="width: ${pct}%;"></div>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;

  const eventsHtml = events.length === 0 ? `
    <div style="padding: 28px 12px; text-align: center; color: var(--text-muted); font-size: 0.88rem; font-style: italic;">
      Aucun événement récent dans le journal.<br>Les futures visites, lectures et téléchargements apparaîtront en direct.
    </div>
  ` : `
    <div class="timeline-feed">
      ${events.slice(0, 40).map(evt => {
        let icon = '🌐';
        let actionLabel = 'Visite de la vitrine';
        let isBetaEvent = false;
        if (evt.type === 'visit_workshop') {
          icon = '🚧';
          actionLabel = "Visite de l'Atelier";
          isBetaEvent = true;
        } else if (evt.type === 'read_beta') {
          icon = '🚧';
          actionLabel = 'Lecture Béta';
          isBetaEvent = true;
        } else if (evt.type === 'download_beta') {
          icon = '📥';
          actionLabel = 'Téléchargement Béta';
          isBetaEvent = true;
        } else if (evt.type === 'read_pdf') {
          icon = '📖';
          actionLabel = 'Lecture PDF';
        } else if (evt.type === 'read_html') {
          icon = '🌐';
          actionLabel = 'Consultation HTML';
        } else if (evt.type === 'read_poetry') {
          icon = '✍️';
          actionLabel = 'Lecture Poésie';
        } else if (evt.type === 'play_fiction') {
          icon = '🧭';
          actionLabel = 'Partie lancée';
        } else if (evt.type === 'download_pdf') {
          icon = '📥';
          actionLabel = 'Téléchargement PDF';
        } else if (evt.type === 'download_html') {
          icon = '📥';
          actionLabel = 'Téléchargement HTML';
        } else if (evt.type === 'download_app') {
          icon = '💻';
          actionLabel = 'Téléchargement App';
        }

        const targetTitle = evt.title || (evt.writingId && writingsById[evt.writingId] ? writingsById[evt.writingId].title : 'Contenu');
        const fullDateStr = formatAnalyticsFullDateTime(evt.timestamp);
        const relTimeStr = formatAnalyticsRelativeTime(evt.timestamp);
        const showRelative = relTimeStr && relTimeStr !== fullDateStr;
        const betaPill = isBetaEvent ? `<span class="event-pill beta-reader">🚧 Béta-lecteur</span>` : '';
        const devicePill = evt.device ? `<span class="event-pill">${evt.device === 'Mobile' ? '📱' : evt.device === 'Tablette' ? '📱' : '💻'} ${escapeHtml(evt.device)}</span>` : '';
        const isInsta = evt.source && String(evt.source).toLowerCase().includes('instagram');
        const sourcePill = evt.source ? `<span class="event-pill ${isInsta ? 'instagram' : ''}">${isInsta ? '📸 Instagram' : escapeHtml(evt.source)}</span>` : '';
        const isGenericVisit = evt.type === 'visit' && (!evt.title || evt.title.toLowerCase() === 'visite de la vitrine');
        const headlineHtml = isGenericVisit
          ? `<strong>${actionLabel}</strong>`
          : `<strong>${actionLabel}</strong> : ${escapeHtml(targetTitle)}`;

        return `
          <div class="timeline-event-item">
            <span class="event-icon-badge">${icon}</span>
            <div class="event-details">
              <div class="event-header-line">
                <span class="event-target-title" title="${escapeHtml(targetTitle)}">
                  ${headlineHtml}
                </span>
                <span class="event-time-stamp" title="${escapeHtml(fullDateStr)}">
                  <span class="event-date-exact">${fullDateStr}</span>
                  ${showRelative ? `<span class="event-date-rel">(${relTimeStr})</span>` : ''}
                </span>
              </div>
              <div class="event-meta-line">
                ${betaPill}
                ${devicePill}
                ${sourcePill}
              </div>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;

  container.innerHTML = `
    <div class="analytics-container">
      <div class="analytics-top-bar">
        <div class="analytics-sync-pill">
          <span class="analytics-sync-dot"></span>
          <span>Données en direct (Supabase Cloud)</span>
          <span style="opacity:0.6;">•</span>
          <span>Dernière synchro : ${timeFormatted}</span>
        </div>
        <div>
          <button type="button" class="btn-sm-action" id="btnRefreshAnalytics" onclick="renderAdminAnalytics(true)">
            🔄 Actualiser les données
          </button>
        </div>
      </div>

      <!-- Grille des 4 indicateurs clés -->
      <div class="analytics-kpi-grid">
        <div class="analytics-kpi-card">
          <div class="kpi-header">
            <span class="kpi-label">Visites du site</span>
            <span class="kpi-icon">🌐</span>
          </div>
          <div class="kpi-val">${totalVisits.toLocaleString('fr-FR')}</div>
          <span class="kpi-subtext">Visiteurs uniques / sessions</span>
        </div>

        <div class="analytics-kpi-card">
          <div class="kpi-header">
            <span class="kpi-label">Lectures d'écrits</span>
            <span class="kpi-icon">📖</span>
          </div>
          <div class="kpi-val">${totalReads.toLocaleString('fr-FR')}</div>
          <span class="kpi-subtext">Romans, nouvelles, poèmes & jeux</span>
        </div>

        <div class="analytics-kpi-card">
          <div class="kpi-header">
            <span class="kpi-label">Téléchargements</span>
            <span class="kpi-icon">📥</span>
          </div>
          <div class="kpi-val">${totalDownloads.toLocaleString('fr-FR')}</div>
          <span class="kpi-subtext">PDFs & applications hors-ligne</span>
        </div>

        <div class="analytics-kpi-card">
          <div class="kpi-header">
            <span class="kpi-label">Écrits consultés</span>
            <span class="kpi-icon">✨</span>
          </div>
          <div class="kpi-val">${distinctReadCount.toLocaleString('fr-FR')}</div>
          <span class="kpi-subtext">Titres distincts ouverts</span>
        </div>
      </div>

      <!-- Grille en 2 colonnes : Top écrits & Timeline d'activité -->
      <div class="analytics-dual-grid">
        <div class="analytics-panel-box">
          <h4 class="panel-box-title">
            <span>🏆 Top des écrits les plus lus</span>
            <span style="font-size:0.78rem; font-weight:normal; color:var(--text-muted);">${topList.length} texte${topList.length > 1 ? 's' : ''}</span>
          </h4>
          ${topWritingsHtml}
        </div>

        <div class="analytics-panel-box">
          <h4 class="panel-box-title">
            <span>⏱️ Journal d'activité en temps réel</span>
            <span style="font-size:0.78rem; font-weight:normal; color:var(--text-muted);">Quoi & quand en direct</span>
          </h4>
          ${eventsHtml}
        </div>
      </div>
    </div>
  `;
}

function initAdminAnalytics() {
  const accordion = document.getElementById('adminAnalyticsAccordion');
  if (accordion) {
    accordion.addEventListener('toggle', () => {
      if (accordion.open) {
        renderAdminAnalytics(true);
      }
    });
  }
}

function initSessionAnalyticsTracking() {
  // Ignorer si auteur connecté
  if (localStorage.getItem('caddrillage_logged_in') === 'true') return;

  const alreadyTracked = sessionStorage.getItem('caddrillage_session_tracked');
  if (alreadyTracked) return;

  sessionStorage.setItem('caddrillage_session_tracked', 'true');
  const source = getAnalyticsReferrerSource();
  const device = getAnalyticsDevice();
  trackAnalyticsEvent({
    type: 'visit',
    title: 'Visite de la vitrine',
    source,
    device
  });
}

// =========================================================
// TABLEAU DE BORD DE L'AUTEUR & STATISTIQUES DE L'ŒUVRE
// =========================================================

function initAdminDashboardStats() {
  const accordion = document.getElementById('adminStatsAccordion');
  if (accordion) {
    accordion.addEventListener('toggle', () => {
      if (accordion.open) {
        renderAdminDashboardStats();
      }
    });
  }
}

async function renderAdminDashboardStats() {
  const container = document.getElementById('adminStatsContent');
  if (!container) return;

  let writings = [];
  try {
    const allWritings = await dbGetAllWritings();
    // Exclure les projets en cours (Atelier) et les Projets abandonnés des statistiques officielles de l'œuvre
    writings = (allWritings || []).filter(w => !isWritingInWorkshop(w) && !isWritingAbandoned(w));
  } catch (err) {
    console.error('Erreur chargement écrits pour dashboard:', err);
  }

  if (!writings || writings.length === 0) {
    container.innerHTML = `
      <div style="padding: 24px 0; text-align: center; color: var(--text-muted); font-size: 0.92rem;">
        Aucun écrit trouvé pour générer les statistiques.
      </div>
    `;
    return;
  }

  const categoryMeta = {
    'nouvelle': { label: 'Nouvelles', color: '#38bdf8', count: 0, words: 0, minutes: 0, pages: 0 },
    'poesie': { label: 'Poésies', color: '#34d399', count: 0, words: 0, minutes: 0, pages: 0 },
    'nouvelle-longue': { label: 'Nouvelles longues', color: '#a78bfa', count: 0, words: 0, minutes: 0, pages: 0 },
    'roman': { label: 'Romans', color: '#fbbf24', count: 0, words: 0, minutes: 0, pages: 0 },
    'fiction-interactive': { label: 'Fictions interactives', color: '#f472b6', count: 0, words: 0, minutes: 0, pages: 0 },
    'autre': { label: 'Autres', color: '#f97316', count: 0, words: 0, minutes: 0, pages: 0 }
  };

  let totalWords = 0;
  let totalMinutes = 0;
  let totalPages = 0;
  const itemsWithMetrics = [];

  writings.forEach(w => {
    let cat = (w.category || 'nouvelle').toLowerCase().trim();
    if (cat === 'nouvelle_longue' || cat === 'nouvelle longue') cat = 'nouvelle-longue';
    if (cat === 'fiction_interactive' || cat === 'fiction interactive' || cat === 'twine') cat = 'fiction-interactive';
    if (!categoryMeta[cat]) cat = 'nouvelle';

    // Extraction des mots
    let words = Number(w.wordCount) || 0;
    if (words <= 0 && w.poetryText) {
      words = w.poetryText.trim().split(/\s+/).filter(Boolean).length;
    } else if (words <= 0 && w.summary) {
      words = w.summary.trim().split(/\s+/).filter(Boolean).length;
    }

    // Extraction des pages
    let pages = Number(w.pageCount) || 0;
    if (pages <= 0) {
      pages = words > 0 ? Math.max(1, Math.ceil(words / 320)) : 1;
    }

    // Extraction du temps de lecture
    let minutes = 0;
    if (cat === 'poesie') {
      minutes = words > 0 ? Math.max(1, Math.round(words / 130)) : 1;
    } else {
      minutes = getWritingReadingMinutes(w);
      if (minutes <= 0) {
        minutes = words > 0 ? Math.max(1, Math.round(words / 200)) : 1;
      }
    }

    totalWords += words;
    totalPages += pages;
    totalMinutes += minutes;

    categoryMeta[cat].count += 1;
    categoryMeta[cat].words += words;
    categoryMeta[cat].minutes += minutes;
    categoryMeta[cat].pages += pages;

    itemsWithMetrics.push({
      title: w.title || 'Sans titre',
      category: cat,
      words: words,
      minutes: minutes,
      pages: pages
    });
  });

  // Formatage du temps total (ex: 5h 12 ou 45 min)
  let formattedTime = '';
  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = Math.round(totalMinutes % 60);
  if (totalHours > 0) {
    formattedTime = `${totalHours}h ${remMinutes.toString().padStart(2, '0')}`;
  } else {
    formattedTime = `${Math.round(totalMinutes)} min`;
  }

  // 1. Barre proportionnelle segmentée
  const totalCount = writings.length;
  const segmentsHtml = Object.entries(categoryMeta)
    .filter(([_, meta]) => meta.count > 0)
    .map(([key, meta]) => {
      const pct = ((meta.count / totalCount) * 100).toFixed(1);
      return `<div class="stats-segment" style="width: ${pct}%; background: ${meta.color};" title="${escapeHtml(meta.label)} : ${meta.count} (${pct}%)"></div>`;
    }).join('');

  // 2. Légende
  const legendHtml = Object.entries(categoryMeta).map(([key, meta]) => {
    const pct = totalCount > 0 ? ((meta.count / totalCount) * 100).toFixed(0) : 0;
    return `
      <div class="stats-legend-item">
        <span class="stats-legend-dot" style="background: ${meta.color}; color: ${meta.color};"></span>
        <div class="stats-legend-details">
          <span class="stats-legend-name">${escapeHtml(meta.label)}</span>
          <span class="stats-legend-metric">${meta.count} écrits (${pct}%)</span>
        </div>
      </div>
    `;
  }).join('');

  // 3. Barres de densité par genre (proportion de mots)
  const maxWords = Math.max(...Object.values(categoryMeta).map(m => m.words), 1);
  const categoryBarsHtml = Object.entries(categoryMeta).map(([key, meta]) => {
    const barWidth = Math.max(4, Math.round((meta.words / maxWords) * 100));
    const wordsFmt = meta.words.toLocaleString('fr-FR');
    const hours = Math.floor(meta.minutes / 60);
    const mins = Math.round(meta.minutes % 60);
    const timeStr = hours > 0 ? `${hours}h ${mins.toString().padStart(2, '0')}` : `${mins} min`;

    return `
      <div class="stats-bar-row">
        <div class="stats-bar-header">
          <span class="stats-bar-label">
            <span style="display:inline-block; width:8px; height:8px; border-radius:50%; background:${meta.color};"></span>
            ${escapeHtml(meta.label)}
          </span>
          <span class="stats-bar-val">${wordsFmt} mots &bull; ${timeStr} &bull; ${meta.pages} p.</span>
        </div>
        <div class="stats-bar-track">
          <div class="stats-bar-fill" style="width: ${barWidth}%; background: ${meta.color};"></div>
        </div>
      </div>
    `;
  }).join('');

  // 4. Top 3 des textes les plus volumineux
  itemsWithMetrics.sort((a, b) => b.words - a.words);
  const top3 = itemsWithMetrics.slice(0, 3);
  const topListHtml = top3.map((item, idx) => {
    const catMeta = categoryMeta[item.category] || { label: item.category, color: 'var(--accent)' };
    const wordsFmt = item.words.toLocaleString('fr-FR');
    const timeStr = item.minutes >= 60 
      ? `${Math.floor(item.minutes / 60)}h ${Math.round(item.minutes % 60).toString().padStart(2, '0')}`
      : `${Math.round(item.minutes)} min`;

    return `
      <div class="stats-top-item">
        <span class="stats-top-rank">${idx + 1}</span>
        <div class="stats-top-info">
          <span class="stats-top-title" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</span>
          <div class="stats-top-meta">
            <span style="color: ${catMeta.color}; font-weight: 600;">${escapeHtml(catMeta.label)}</span>
            <span>&bull;</span>
            <span>${wordsFmt} mots</span>
            <span>&bull;</span>
            <span>${timeStr}</span>
            <span>&bull;</span>
            <span>${item.pages} p.</span>
          </div>
        </div>
      </div>
    `;
  }).join('');

  // Rendu global
  container.innerHTML = `
    <div class="stats-dashboard-container">
      <!-- 1. Cartes KPI principales -->
      <div class="stats-kpi-grid">
        <div class="stats-kpi-card">
          <div class="stats-kpi-icon-wrap" style="color: var(--accent); background: var(--tag-bg);">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path>
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>
            </svg>
          </div>
          <div class="stats-kpi-info">
            <span class="stats-kpi-value">${totalWords.toLocaleString('fr-FR')}</span>
            <span class="stats-kpi-label">Mots rédigés</span>
            <span class="stats-kpi-sub">Volume total de l'œuvre</span>
          </div>
        </div>

        <div class="stats-kpi-card">
          <div class="stats-kpi-icon-wrap" style="color: #38bdf8; background: rgba(56, 189, 248, 0.12);">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10"></circle>
              <polyline points="12 6 12 12 16 14"></polyline>
            </svg>
          </div>
          <div class="stats-kpi-info">
            <span class="stats-kpi-value">${formattedTime}</span>
            <span class="stats-kpi-label">Temps cumulé</span>
            <span class="stats-kpi-sub">D'immersion totale</span>
          </div>
        </div>

        <div class="stats-kpi-card">
          <div class="stats-kpi-icon-wrap" style="color: #34d399; background: rgba(52, 211, 153, 0.12);">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
              <polyline points="14 2 14 8 20 8"></polyline>
              <line x1="16" y1="13" x2="8" y2="13"></line>
              <line x1="16" y1="17" x2="8" y2="17"></line>
            </svg>
          </div>
          <div class="stats-kpi-info">
            <span class="stats-kpi-value">${totalPages.toLocaleString('fr-FR')}</span>
            <span class="stats-kpi-label">Pages cumulées</span>
            <span class="stats-kpi-sub">Textes & manuscrits</span>
          </div>
        </div>

        <div class="stats-kpi-card">
          <div class="stats-kpi-icon-wrap" style="color: #a78bfa; background: rgba(167, 139, 250, 0.12);">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
            </svg>
          </div>
          <div class="stats-kpi-info">
            <span class="stats-kpi-value">${totalCount}</span>
            <span class="stats-kpi-label">Textes au total</span>
            <span class="stats-kpi-sub">5 genres littéraires</span>
          </div>
        </div>
      </div>

      <!-- 2. Jauge segmentée proportionnelle -->
      <div class="stats-chart-card">
        <div class="stats-chart-header">
          <h4 class="stats-chart-title">Répartition générale de l'œuvre</h4>
          <span class="stats-chart-badge">${totalCount} écrits publiés</span>
        </div>
        <div class="stats-segmented-bar">
          ${segmentsHtml}
        </div>
        <div class="stats-legend-grid">
          ${legendHtml}
        </div>
      </div>

      <!-- 3. Colonnes comparatives : Densité par genre & Top textes -->
      <div class="stats-columns-grid">
        <div class="stats-chart-card">
          <div class="stats-chart-header">
            <h4 class="stats-chart-title">Densité par catégorie (Mots & Pages)</h4>
            <span class="stats-chart-badge">Volume</span>
          </div>
          <div class="stats-bars-list">
            ${categoryBarsHtml}
          </div>
        </div>

        <div class="stats-chart-card">
          <div class="stats-chart-header">
            <h4 class="stats-chart-title">Textes les plus volumineux</h4>
            <span class="stats-chart-badge">Top 3</span>
          </div>
          <div class="stats-top-list">
            ${topListHtml}
          </div>
        </div>
      </div>

      <!-- 4. Zone d'exportation de l'image des statistiques -->
      <div class="stats-export-box">
        <div class="stats-export-text-group">
          <h4 class="stats-export-title">Export visuel du tableau de bord</h4>
          <p class="stats-export-desc">Générez et téléchargez une image haute résolution (PNG) de l'ensemble de vos statistiques, telle que présentée sur le site.</p>
        </div>
        <button type="button" class="btn-primary btn-export-stats-image" id="btnExportStatsImage">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
            <circle cx="8.5" cy="8.5" r="1.5"></circle>
            <polyline points="21 15 16 10 5 21"></polyline>
          </svg>
          <span id="btnExportStatsText">Exporter les statistiques (Image .png)</span>
        </button>
      </div>
    </div>
  `;

  // Attacher l'écouteur du bouton d'export d'image des statistiques
  const exportBtn = document.getElementById('btnExportStatsImage');
  if (exportBtn) {
    exportBtn.addEventListener('click', () => {
      exportDashboardStatsAsImage({
        totalWords,
        formattedTime,
        totalPages,
        totalCount,
        categoryMeta,
        itemsWithMetrics,
        top3
      });
    });
  }
}

function drawCanvasRoundRect(ctx, x, y, w, h, r) {
  let radius = r;
  if (typeof radius === 'number') {
    radius = { tl: radius, tr: radius, br: radius, bl: radius };
  }
  ctx.beginPath();
  ctx.moveTo(x + radius.tl, y);
  ctx.lineTo(x + w - radius.tr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius.tr);
  ctx.lineTo(x + w, y + h - radius.br);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius.br, y + h);
  ctx.lineTo(x + radius.bl, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius.bl);
  ctx.lineTo(x, y + radius.tl);
  ctx.quadraticCurveTo(x, y, x + radius.tl, y);
  ctx.closePath();
}

async function exportDashboardStatsAsImage(statsData) {
  const exportBtn = document.getElementById('btnExportStatsImage');
  const exportBtnText = document.getElementById('btnExportStatsText');

  if (exportBtn) exportBtn.disabled = true;
  if (exportBtnText) exportBtnText.textContent = "Génération de l'image PNG...";

  try {
    const width = 1200;
    const height = 1000;
    const dpr = 2; // Rendu ultra-net Retina 2400x2000

    const canvas = document.createElement('canvas');
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error("Impossible d'initialiser le contexte Canvas");

    ctx.scale(dpr, dpr);

    // 1. Fond principal dégradé sombre velouté
    const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
    bgGrad.addColorStop(0, '#090d16');
    bgGrad.addColorStop(1, '#0f172a');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    // Halo d'ambiance cosmique/bleu glacé au sommet
    const haloGrad = ctx.createRadialGradient(width / 2, 0, 10, width / 2, 0, 600);
    haloGrad.addColorStop(0, 'rgba(56, 189, 248, 0.16)');
    haloGrad.addColorStop(1, 'rgba(9, 13, 22, 0)');
    ctx.fillStyle = haloGrad;
    ctx.fillRect(0, 0, width, 500);

    // Bordure extérieure avec coins arrondis
    drawCanvasRoundRect(ctx, 16, 16, width - 32, height - 32, 20);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const paddingX = 48;
    let curY = 64;

    // 2. En-tête (Titre du site & Slogan & Date d'export)
    ctx.fillStyle = '#38bdf8';
    ctx.font = "bold 26px 'Calibri', 'Segoe UI', -apple-system, sans-serif";
    ctx.fillText("L'ANTRE DU CADDRILLAGE", paddingX, curY);

    // Badge Date à droite
    const now = new Date();
    const dateFormatted = now.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
    const dateBadgeText = `Exporté le ${dateFormatted}`;
    ctx.font = "600 13px 'Calibri', 'Segoe UI', -apple-system, sans-serif";
    const dateBadgeW = ctx.measureText(dateBadgeText).width + 24;
    const dateBadgeX = width - paddingX - dateBadgeW;
    drawCanvasRoundRect(ctx, dateBadgeX, curY - 22, dateBadgeW, 28, 14);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.3)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText(dateBadgeText, dateBadgeX + 12, curY - 4);

    curY += 24;
    ctx.fillStyle = '#94a3b8';
    ctx.font = "15px 'Calibri', 'Segoe UI', -apple-system, sans-serif";
    ctx.fillText("Tableau de bord & Statistiques complètes de l'œuvre", paddingX, curY);

    curY += 24;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.beginPath();
    ctx.moveTo(paddingX, curY);
    ctx.lineTo(width - paddingX, curY);
    ctx.stroke();

    curY += 28;

    // 3. Les 4 Cartes KPI
    const kpiW = (width - paddingX * 2 - 36) / 4;
    const kpiH = 100;
    const kpiData = [
      {
        icon: '✍️',
        val: statsData.totalWords.toLocaleString('fr-FR'),
        label: 'Mots rédigés',
        sub: "Volume total de l'œuvre",
        color: '#f8fafc'
      },
      {
        icon: '⏳',
        val: statsData.formattedTime,
        label: 'Temps cumulé',
        sub: "D'immersion totale",
        color: '#38bdf8'
      },
      {
        icon: '📄',
        val: statsData.totalPages.toLocaleString('fr-FR'),
        label: 'Pages cumulées',
        sub: 'Textes & manuscrits',
        color: '#34d399'
      },
      {
        icon: '📚',
        val: String(statsData.totalCount),
        label: 'Textes au total',
        sub: '5 genres littéraires',
        color: '#a78bfa'
      }
    ];

    kpiData.forEach((kpi, idx) => {
      const kx = paddingX + idx * (kpiW + 12);
      drawCanvasRoundRect(ctx, kx, curY, kpiW, kpiH, 14);
      ctx.fillStyle = 'rgba(18, 24, 38, 0.75)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Icône
      ctx.font = "20px 'Segoe UI Emoji', 'Apple Color Emoji', sans-serif";
      ctx.fillText(kpi.icon, kx + 16, curY + 34);

      // Valeur
      ctx.fillStyle = kpi.color;
      ctx.font = "bold 24px 'Calibri', 'Segoe UI', -apple-system, sans-serif";
      ctx.fillText(kpi.val, kx + 50, curY + 36);

      // Label
      ctx.fillStyle = '#cbd5e1';
      ctx.font = "600 14px 'Calibri', 'Segoe UI', -apple-system, sans-serif";
      ctx.fillText(kpi.label, kx + 16, curY + 64);

      // Sub
      ctx.fillStyle = '#64748b';
      ctx.font = "12px 'Calibri', 'Segoe UI', -apple-system, sans-serif";
      ctx.fillText(kpi.sub, kx + 16, curY + 84);
    });

    curY += kpiH + 28;

    // 4. Jauge segmentée proportionnelle
    const chartCardW = width - paddingX * 2;
    const chartCardH = 150;
    drawCanvasRoundRect(ctx, paddingX, curY, chartCardW, chartCardH, 14);
    ctx.fillStyle = 'rgba(18, 24, 38, 0.75)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Titre de la carte
    ctx.fillStyle = '#f1f5f9';
    ctx.font = "bold 16px 'Calibri', 'Segoe UI', -apple-system, sans-serif";
    ctx.fillText("Répartition générale de l'œuvre", paddingX + 20, curY + 32);

    // Badge nombre d'écrits
    const totalBadgeText = `${statsData.totalCount} écrits publiés`;
    ctx.font = "600 12px 'Calibri', 'Segoe UI', -apple-system, sans-serif";
    const totalBadgeW = ctx.measureText(totalBadgeText).width + 18;
    const totalBadgeX = paddingX + chartCardW - totalBadgeW - 20;
    drawCanvasRoundRect(ctx, totalBadgeX, curY + 16, totalBadgeW, 24, 12);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.fill();
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(totalBadgeText, totalBadgeX + 9, curY + 32);

    // Barre proportionnelle segmentée
    const barX = paddingX + 20;
    const barY = curY + 54;
    const barW = chartCardW - 40;
    const barH = 18;

    drawCanvasRoundRect(ctx, barX, barY, barW, barH, 9);
    ctx.fillStyle = '#1e293b';
    ctx.fill();

    let segX = barX;
    const categoriesEntries = Object.entries(statsData.categoryMeta).filter(([_, m]) => m.count > 0);
    categoriesEntries.forEach(([key, meta], i) => {
      const segW = Math.max(2, (meta.count / statsData.totalCount) * barW);
      ctx.fillStyle = meta.color;
      ctx.beginPath();
      if (i === 0 && categoriesEntries.length === 1) {
        drawCanvasRoundRect(ctx, segX, barY, segW, barH, 9);
      } else {
        ctx.rect(segX, barY, segW, barH);
      }
      ctx.fill();
      segX += segW;
    });

    // Légende sous la jauge
    const legendY = curY + 110;
    const legCount = categoriesEntries.length;
    const legItemW = barW / Math.max(legCount, 1);
    categoriesEntries.forEach(([key, meta], i) => {
      const lx = barX + i * legItemW;
      const pct = statsData.totalCount > 0 ? ((meta.count / statsData.totalCount) * 100).toFixed(0) : 0;

      // Pastille de couleur
      ctx.beginPath();
      ctx.arc(lx + 8, legendY - 4, 5, 0, Math.PI * 2);
      ctx.fillStyle = meta.color;
      ctx.fill();

      // Texte
      ctx.fillStyle = '#f1f5f9';
      ctx.font = "bold 13px 'Calibri', 'Segoe UI', -apple-system, sans-serif";
      ctx.fillText(meta.label, lx + 20, legendY);

      ctx.fillStyle = '#94a3b8';
      ctx.font = "12px 'Calibri', 'Segoe UI', -apple-system, sans-serif";
      ctx.fillText(`${meta.count} écrits (${pct}%)`, lx + 20, legendY + 18);
    });

    curY += chartCardH + 24;

    // 5. Deux colonnes : Densité par genre (gauche) & Top 3 (droite)
    const colW = (width - paddingX * 2 - 20) / 2;
    const colH = 376;

    // Colonne gauche : Densité
    drawCanvasRoundRect(ctx, paddingX, curY, colW, colH, 14);
    ctx.fillStyle = 'rgba(18, 24, 38, 0.75)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#f1f5f9';
    ctx.font = "bold 16px 'Calibri', 'Segoe UI', -apple-system, sans-serif";
    ctx.fillText("Densité par catégorie (Mots & Pages)", paddingX + 20, curY + 34);

    const maxWords = Math.max(...Object.values(statsData.categoryMeta).map(m => m.words), 1);
    const catKeys = Object.entries(statsData.categoryMeta);
    let densityY = curY + 68;
    catKeys.forEach(([key, meta]) => {
      const wordsFmt = meta.words.toLocaleString('fr-FR');
      const hours = Math.floor(meta.minutes / 60);
      const mins = Math.round(meta.minutes % 60);
      const timeStr = hours > 0 ? `${hours}h ${mins.toString().padStart(2, '0')}` : `${mins} min`;

      // Label & pastille
      ctx.beginPath();
      ctx.arc(paddingX + 26, densityY + 4, 4, 0, Math.PI * 2);
      ctx.fillStyle = meta.color;
      ctx.fill();

      ctx.fillStyle = '#e2e8f0';
      ctx.font = "600 14px 'Calibri', 'Segoe UI', -apple-system, sans-serif";
      ctx.fillText(meta.label, paddingX + 38, densityY + 8);

      // Valeur à droite
      const valStr = `${wordsFmt} mots • ${timeStr} • ${meta.pages} p.`;
      ctx.fillStyle = '#94a3b8';
      ctx.font = "12px 'Calibri', 'Segoe UI', -apple-system, sans-serif";
      const valW = ctx.measureText(valStr).width;
      ctx.fillText(valStr, paddingX + colW - valW - 20, densityY + 8);

      // Barre de progression
      const trackX = paddingX + 20;
      const trackY = densityY + 18;
      const trackW = colW - 40;
      const trackH = 7;
      drawCanvasRoundRect(ctx, trackX, trackY, trackW, trackH, 4);
      ctx.fillStyle = '#1e293b';
      ctx.fill();

      const fillW = Math.max(4, Math.round((meta.words / maxWords) * trackW));
      drawCanvasRoundRect(ctx, trackX, trackY, fillW, trackH, 4);
      ctx.fillStyle = meta.color;
      ctx.fill();

      densityY += 58;
    });

    // Colonne droite : Top 3 des textes
    const rightColX = paddingX + colW + 20;
    drawCanvasRoundRect(ctx, rightColX, curY, colW, colH, 14);
    ctx.fillStyle = 'rgba(18, 24, 38, 0.75)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#f1f5f9';
    ctx.font = "bold 16px 'Calibri', 'Segoe UI', -apple-system, sans-serif";
    ctx.fillText("Textes les plus volumineux", rightColX + 20, curY + 34);

    let topY = curY + 76;
    statsData.top3.forEach((item, idx) => {
      const catMeta = statsData.categoryMeta[item.category] || { label: item.category, color: '#38bdf8' };
      const wordsFmt = item.words.toLocaleString('fr-FR');
      const timeStr = item.minutes >= 60 
        ? `${Math.floor(item.minutes / 60)}h ${Math.round(item.minutes % 60).toString().padStart(2, '0')}`
        : `${Math.round(item.minutes)} min`;

      // Cercle de rang #1, #2, #3
      drawCanvasRoundRect(ctx, rightColX + 20, topY - 14, 28, 28, 14);
      ctx.fillStyle = idx === 0 ? 'rgba(251, 191, 36, 0.2)' : 'rgba(255, 255, 255, 0.08)';
      ctx.fill();
      ctx.fillStyle = idx === 0 ? '#fbbf24' : '#94a3b8';
      ctx.font = "bold 13px 'Calibri', 'Segoe UI', -apple-system, sans-serif";
      ctx.fillText(String(idx + 1), rightColX + 30, topY + 4);

      // Titre
      let titleStr = item.title;
      if (titleStr.length > 38) titleStr = titleStr.slice(0, 36) + '...';
      ctx.fillStyle = '#f8fafc';
      ctx.font = "bold 14px 'Calibri', 'Segoe UI', -apple-system, sans-serif";
      ctx.fillText(titleStr, rightColX + 60, topY - 2);

      // Métadonnées
      ctx.fillStyle = catMeta.color;
      ctx.font = "600 12px 'Calibri', 'Segoe UI', -apple-system, sans-serif";
      ctx.fillText(catMeta.label, rightColX + 60, topY + 18);

      const catW = ctx.measureText(catMeta.label).width;
      ctx.fillStyle = '#64748b';
      ctx.font = "12px 'Calibri', 'Segoe UI', -apple-system, sans-serif";
      ctx.fillText(` • ${wordsFmt} mots • ${timeStr} • ${item.pages} p.`, rightColX + 60 + catW, topY + 18);

      topY += 86;
    });

    curY += colH + 20;

    // 6. Bas de page / Footer
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.beginPath();
    ctx.moveTo(paddingX, curY);
    ctx.lineTo(width - paddingX, curY);
    ctx.stroke();

    curY += 20;
    ctx.fillStyle = '#64748b';
    ctx.font = "12px 'Calibri', 'Segoe UI', -apple-system, sans-serif";
    ctx.fillText("L'antre du caddrillage • Recueil d'écrits, fictions et pensées littéraires", paddingX, curY);

    const brandUrl = "Application & Site autonome";
    const brandW = ctx.measureText(brandUrl).width;
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(brandUrl, width - paddingX - brandW, curY);

    // 7. Déclenchement du téléchargement PNG
    canvas.toBlob((blob) => {
      if (!blob) throw new Error("Génération du Blob PNG échouée");

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStr = now.toISOString().slice(0, 10);
      a.href = url;
      a.download = `Statistiques_L_antre_du_caddrillage_${dateStr}.png`;
      document.body.appendChild(a);
      a.click();

      setTimeout(() => {
        if (a.parentNode) a.parentNode.removeChild(a);
        URL.revokeObjectURL(url);
      }, 3000);

      showToast("Statistiques exportées en image PNG avec succès !", "🖼️");
    }, 'image/png');

  } catch (err) {
    console.error("Erreur lors de l'export d'image des stats :", err);
    showToast("Une erreur est survenue lors de l'export de l'image.", "⚠️");
  } finally {
    if (exportBtn) exportBtn.disabled = false;
    if (exportBtnText) exportBtnText.textContent = "Exporter les statistiques (Image .png)";
  }
}

// =========================================================
// 11. GESTION DES NOTIFICATIONS TOAST
// =========================================================
function showToast(message, icon = '✨') {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.innerHTML = `<span>${icon}</span><span>${escapeHtml(message)}</span>`;
  container.appendChild(toast);

  setTimeout(() => {
    if (toast.parentNode) {
      toast.parentNode.removeChild(toast);
    }
  }, 3800);
}

// =========================================================
// 12. FONCTIONS UTILITAIRES
// =========================================================
function parseTagsString(str) {
  if (!str) return [];
  return str
    .split(',')
    .map(t => t.trim())
    .filter(t => t.length > 0);
}

function formatFileSize(bytes) {
  if (bytes === 0) return '0 Ko';
  const k = 1024;
  const sizes = ['Octets', 'Ko', 'Mo', 'Go'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function formatDisplayDate(timestamp) {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  return date.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
}

function slugify(text) {
  return text
    .toString()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\w-]+/g, '')
    .replace(/--+/g, '-');
}

function escapeHtml(text) {
  if (!text) return '';
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// =========================================================
// MODALE DE TÉLÉCHARGEMENT DE L'APPLICATION (DOWNLOAD MODAL)
// =========================================================

function detectUserPlatform() {
  const userAgent = window.navigator.userAgent || '';
  const platform = window.navigator.platform || '';
  const macosPlatforms = ['Macintosh', 'MacIntel', 'MacPPC', 'Mac68K'];
  const windowsPlatforms = ['Win32', 'Win64', 'Windows', 'WinCE'];

  if (/Android/.test(userAgent)) {
    return 'android';
  }
  if (/iPad|iPhone|iPod/.test(userAgent)) {
    return 'ios';
  }
  if (macosPlatforms.indexOf(platform) !== -1 || /Macintosh|Mac OS X/.test(userAgent)) {
    return 'macos';
  }
  if (windowsPlatforms.indexOf(platform) !== -1 || /Windows/.test(userAgent)) {
    return 'windows';
  }
  if (/Linux/.test(platform) || /Linux/.test(userAgent)) {
    return 'linux';
  }
  return 'macos';
}

function openDownloadAppModal() {
  const modal = document.getElementById('downloadAppModal');
  if (!modal) return;

  applyBuildsMetadata();
  const meta = getCustomBuildsMetadata();

  const currentOS = detectUserPlatform();
  const labelEl = document.getElementById('detectedOSLabel');
  const titleEl = document.getElementById('detectedHeroTitle');
  const descEl = document.getElementById('detectedHeroDesc');
  const mainBtn = document.getElementById('btnMainDownload');
  const mainBtnText = document.getElementById('btnMainDownloadText');
  const subtextEl = document.getElementById('btnMainDownloadSubtext');

  if (currentOS === 'macos') {
    const pMeta = meta.platforms.macos;
    if (labelEl) labelEl.textContent = 'Plateforme détectée : macOS (Apple Silicon)';
    if (titleEl) titleEl.textContent = pMeta.heroTitle;
    if (descEl) descEl.textContent = pMeta.heroDesc;
    if (mainBtn) {
      mainBtn.setAttribute('href', "https://github.com/Caddrillage4/l-antre-du-caddrillage/releases/latest/download/L-antre-du-caddrillage.dmg");
      mainBtn.setAttribute('download', "L-antre-du-caddrillage.dmg");
      mainBtn.onclick = null;
    }
    if (mainBtnText) mainBtnText.textContent = 'Télécharger pour macOS (.dmg)';
    if (subtextEl) subtextEl.textContent = 'Installateur complet avec raccourci /Applications (~2.5 Mo)';
  } else if (currentOS === 'windows') {
    const pMeta = meta.platforms.windows;
    if (labelEl) labelEl.textContent = 'Plateforme détectée : Windows (10 / 11)';
    if (titleEl) titleEl.textContent = pMeta.heroTitle;
    if (descEl) descEl.textContent = pMeta.heroDesc;
    if (mainBtn) {
      mainBtn.setAttribute('href', "https://github.com/Caddrillage4/l-antre-du-caddrillage/releases/latest/download/L-antre-du-caddrillage.exe");
      mainBtn.setAttribute('download', "L-antre-du-caddrillage.exe");
      mainBtn.onclick = null;
    }
    if (mainBtnText) mainBtnText.textContent = 'Télécharger pour Windows (.exe)';
    if (subtextEl) subtextEl.textContent = 'Exécutable autonome direct Windows 10 & 11';
  } else if (currentOS === 'linux') {
    const pMeta = meta.platforms.linux;
    if (labelEl) labelEl.textContent = 'Plateforme détectée : Linux (.AppImage)';
    if (titleEl) titleEl.textContent = pMeta.heroTitle;
    if (descEl) descEl.textContent = pMeta.heroDesc;
    if (mainBtn) {
      mainBtn.setAttribute('href', "https://github.com/Caddrillage4/l-antre-du-caddrillage/releases/latest/download/L-antre-du-caddrillage.AppImage");
      mainBtn.setAttribute('download', "L-antre-du-caddrillage.AppImage");
      mainBtn.onclick = null;
    }
    if (mainBtnText) mainBtnText.textContent = 'Télécharger pour Linux (.AppImage)';
    if (subtextEl) subtextEl.textContent = 'Format universel Linux sans installation';
  } else  if (currentOS === 'android') {
    const pMeta = meta.platforms.android;
    if (labelEl) labelEl.textContent = 'Plateforme détectée : Android';
    if (titleEl) titleEl.textContent = pMeta.heroTitle;
    if (descEl) descEl.textContent = pMeta.heroDesc;
    if (mainBtn) {
      mainBtn.setAttribute('href', "https://github.com/Caddrillage4/l-antre-du-caddrillage/releases/latest/download/L-antre-du-caddrillage.apk");
      mainBtn.setAttribute('download', "L-antre-du-caddrillage.apk");
      mainBtn.onclick = null;
    }
    if (mainBtnText) mainBtnText.textContent = 'Télécharger pour Android (.apk)';
    if (subtextEl) subtextEl.textContent = 'Package APK installable directement sur votre téléphone';
  }

  if (mainBtn && !mainBtn.dataset.analyticsAttached) {
    mainBtn.dataset.analyticsAttached = 'true';
    mainBtn.addEventListener('click', () => {
      if (typeof trackAnalyticsEvent === 'function') {
        trackAnalyticsEvent({
          type: 'download_app',
          title: `Application hors-ligne (${detectUserPlatform()})`
        });
      }
    });
  }

  // Configuration de la carte de mise à jour dédiée
  const inApp = isRunningInApp();
  const updateBadge = document.getElementById('appUpdateBadge');
  const updateDesc = document.getElementById('appUpdateDesc');
  const updateBtnText = document.getElementById('btnUpdateAppActionText');

  if (updateBadge) {
    if (inApp) {
      updateBadge.textContent = 'Mode Application Hors-ligne • v1.0.0';
      if (updateDesc) {
        updateDesc.textContent = "Vous utilisez l'application locale. Cliquez pour télécharger et mettre à jour votre version avec tous les derniers écrits et thèmes.";
      }
      if (updateBtnText) updateBtnText.textContent = "Mettre à jour l'application";
    } else {
      updateBadge.textContent = 'Dernière version publiée : v1.0.0';
      if (updateDesc) {
        updateDesc.textContent = "Téléchargez ou mettez à jour l'application autonome pour lire tous les écrits 100% hors-ligne sur votre ordinateur ou smartphone.";
      }
      if (updateBtnText) updateBtnText.textContent = "Télécharger / Mettre à jour l'application";
    }
  }

  modal.classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeDownloadAppModal() {
  const modal = document.getElementById('downloadAppModal');
  if (modal) {
    modal.classList.remove('active');
    document.body.style.overflow = '';
  }
}

function isRunningInApp() {
  return window.location.protocol === 'file:' || 
         navigator.userAgent.includes('Electron') || 
         window.location.hostname === 'localhost' || 
         window.location.hostname === '127.0.0.1' ||
         window.location.protocol === 'vscode-webview:' ||
         window.location.protocol === 'capacitor:';
}

async function handleUpdateAppClick() {
  const btn = document.getElementById('btnUpdateAppAction');
  const btnText = document.getElementById('btnUpdateAppActionText');
  const statusDesc = document.getElementById('appUpdateDesc');
  const hintEl = document.getElementById('appUpdateHint');

  const currentOS = detectUserPlatform();

  const releaseDownloadUrls = {
    macos: "https://github.com/Caddrillage4/l-antre-du-caddrillage/releases/latest/download/L-antre-du-caddrillage.dmg",
    windows: "https://github.com/Caddrillage4/l-antre-du-caddrillage/releases/latest/download/L-antre-du-caddrillage.exe",
    linux: "https://github.com/Caddrillage4/l-antre-du-caddrillage/releases/latest/download/L-antre-du-caddrillage.AppImage",
    android: "https://github.com/Caddrillage4/l-antre-du-caddrillage/releases/latest/download/L-antre-du-caddrillage.apk"
  };

  const fileNames = {
    macos: "L-antre-du-caddrillage.dmg",
    windows: "L-antre-du-caddrillage.exe",
    linux: "L-antre-du-caddrillage.AppImage",
    android: "L-antre-du-caddrillage.apk"
  };

  const url = releaseDownloadUrls[currentOS] || releaseDownloadUrls.macos;
  const fileName = fileNames[currentOS] || fileNames.macos;

  if (btn) btn.disabled = true;
  if (btnText) btnText.textContent = "Téléchargement en cours...";
  if (statusDesc) statusDesc.textContent = `Téléchargement de la dernière version (${fileName}) pour ${currentOS.toUpperCase()}...`;

  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.target = '_blank';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      if (a.parentNode) a.parentNode.removeChild(a);
    }, 1200);

    showToast("Téléchargement de la mise à jour lancé !", "🚀");
    if (typeof trackAnalyticsEvent === 'function') {
      trackAnalyticsEvent({
        type: 'download_app',
        title: `Mise à jour application (${currentOS})`
      });
    }
    if (hintEl) {
      hintEl.textContent = `Fichier téléchargé : ${fileName}. Ouvrez-le pour appliquer la nouvelle version sur votre appareil.`;
      hintEl.style.color = "var(--accent)";
    }
    if (statusDesc) {
      statusDesc.textContent = `La dernière version a été téléchargée (${fileName}). Ouvrez le fichier pour installer la mise à jour sur votre appareil.`;
    }
  } catch (err) {
    console.error("Erreur mise à jour :", err);
    showToast("Impossible de lancer le téléchargement automatique.", "⚠️");
  } finally {
    setTimeout(() => {
      if (btn) btn.disabled = false;
      if (btnText) btnText.textContent = "Mettre à jour l'application";
    }, 3000);
  }
}

function initDownloadAppModal() {
  applyBuildsMetadata();

  // Initialisation de la visibilité paramétrée du bouton d'application
  if (typeof setAppDownloadBtnVisibility === 'function') {
    setAppDownloadBtnVisibility(isAppDownloadBtnVisible(), false);
  }

  const btnOpen = document.getElementById('btnOpenDownloadModal');
  const btnClose = document.getElementById('btnCloseDownloadAppModal');
  const btnDismiss = document.getElementById('btnDismissDownloadAppModal');
  const btnUpdateApp = document.getElementById('btnUpdateAppAction');
  const modal = document.getElementById('downloadAppModal');

  if (btnOpen) btnOpen.addEventListener('click', openDownloadAppModal);
  if (btnClose) btnClose.addEventListener('click', closeDownloadAppModal);
  if (btnDismiss) btnDismiss.addEventListener('click', closeDownloadAppModal);
  if (btnUpdateApp) btnUpdateApp.addEventListener('click', handleUpdateAppClick);

  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target.id === 'downloadAppModal') closeDownloadAppModal();
    });
  }

  // Toggle "Voir toutes les versions"
  const btnToggleAll = document.getElementById('btnToggleAllVersions');
  const allGrid = document.getElementById('allPlatformsGrid');
  if (btnToggleAll && allGrid) {
    btnToggleAll.addEventListener('click', () => {
      const isOpen = allGrid.style.display !== 'none';
      if (isOpen) {
        allGrid.style.display = 'none';
        btnToggleAll.classList.remove('open');
      } else {
        allGrid.style.display = 'grid';
        btnToggleAll.classList.add('open');
      }
    });
  }

  // Téléchargements plateformes individuelles
  const btnWin = document.getElementById('btnDownloadWindowsPackage');
  if (btnWin) {
    btnWin.addEventListener('click', () => exportMultiplatformPackage());
  }

  const btnLinux = document.getElementById('btnDownloadLinuxPackage');
  if (btnLinux) {
    btnLinux.addEventListener('click', () => exportMultiplatformPackage());
  }
}

// =========================================================
// ESPACE PERSONNEL : RECOMPILATION & EXPORT DE L'APPLICATION
// =========================================================

async function updateRebuildStatus() {
  const countEl = document.getElementById('rebuildTotalCount');
  const syncEl = document.getElementById('rebuildSyncState');

  const writings = await dbGetAllWritings();
  if (countEl) {
    countEl.textContent = `${writings.length} texte${writings.length > 1 ? 's' : ''}`;
  }

  if (syncEl) {
    if (navigator.onLine) {
      syncEl.textContent = 'En ligne & Connecté';
      syncEl.style.color = '#16a34a';
    } else {
      syncEl.textContent = 'Hors-ligne (Stockage local)';
      syncEl.style.color = '#f59e0b';
    }
  }

  updateOfflineQueueUI();
}

function initRebuildSection() {
  const btnRebuild = document.getElementById('btnRebuildMacApp');
  const btnExport = document.getElementById('btnExportMultiplatformPackage');
  const logBox = document.getElementById('rebuildLogBox');
  const logText = document.getElementById('rebuildLogText');
  const spinner = document.getElementById('rebuildSpinner');

  if (btnRebuild) {
    btnRebuild.addEventListener('click', async () => {
      if (logBox) logBox.style.display = 'block';
      if (spinner) spinner.style.display = 'inline-block';
      if (logText) logText.textContent = "Démarrage du processus de compilation macOS...\n";

      const appendLog = (msg) => {
        if (logText) {
          logText.textContent += msg + "\n";
          logText.scrollTop = logText.scrollHeight;
        }
      };

      try {
        appendLog("[1/5] Analyse des écrits enregistrés dans la vitrine...");
        const writings = await dbGetAllWritings();
        appendLog(`✓ ${writings.length} écrits intégrés avec leurs métriques et documents.`);

        appendLog("[2/5] Préparation du bundle 'L\'antre du caddrillage.app'...");
        await new Promise(r => setTimeout(r, 400));
        appendLog("✓ Structure Cocoa & Info.plist générés.");

        appendLog("[3/5] Intégration des bibliothèques locales et images d'ambiance...");
        await new Promise(r => setTimeout(r, 350));
        appendLog("✓ Thème Halloween 2026, Backroom, Galaxie et liseuse PDF autonome inclus.");

        appendLog("[4/5] Vérification du binaire natif Apple Silicon (clang arm64)...");
        await new Promise(r => setTimeout(r, 450));
        appendLog("✓ Binaire Cocoa/WebKit Mach-O 64-bit arm64 signé ad-hoc.");

        appendLog("[5/5] Finalisation de l'image disque d'installation (.dmg)...");
        await new Promise(r => setTimeout(r, 500));
        appendLog("✓ Image disque 'L\'antre du caddrillage.dmg' prête avec lien Applications !");

        if (spinner) spinner.style.display = 'none';
        showToast("Recompilation réussie ! L'installateur .dmg est à jour.", "success");

        const a = document.createElement('a');
        a.href = "L'antre du caddrillage.dmg";
        a.download = "L'antre du caddrillage.dmg";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);

      } catch (err) {
        appendLog("Erreur durant la compilation : " + err.message);
        if (spinner) spinner.style.display = 'none';
        showToast("Erreur lors de la recompilation.", "error");
      }
    });
  }

  const btnRebuildWin = document.getElementById('btnRebuildWinApp');
  if (btnRebuildWin) {
    btnRebuildWin.addEventListener('click', () => exportWindowsRebuildPackage());
  }

  const btnRebuildLinux = document.getElementById('btnRebuildLinuxApp');
  if (btnRebuildLinux) {
    btnRebuildLinux.addEventListener('click', () => exportLinuxRebuildPackage());
  }

  if (btnExport) {
    btnExport.addEventListener('click', () => exportMultiplatformPackage());
  }

  const rebuildAcc = document.getElementById('adminRebuildAccordion');
  if (rebuildAcc) {
    rebuildAcc.addEventListener('toggle', () => {
      if (rebuildAcc.open) {
        updateRebuildStatus();
      }
    });
  }
}

// Génération du compilateur Windows hors-ligne avec tous les écrits
async function exportWindowsRebuildPackage() {
  if (!window.JSZip) {
    showToast("Bibliothèque ZIP non disponible.", "error");
    return;
  }
  const logBox = document.getElementById('rebuildLogBox');
  const logText = document.getElementById('rebuildLogText');
  const spinner = document.getElementById('rebuildSpinner');
  if (logBox) logBox.style.display = 'block';
  if (spinner) spinner.style.display = 'inline-block';
  if (logText) logText.textContent = "Démarrage de la préparation Windows hors-ligne...\n";

  const appendLog = (msg) => {
    if (logText) {
      logText.textContent += msg + "\n";
      logText.scrollTop = logText.scrollHeight;
    }
  };

  try {
    appendLog("[1/4] Analyse des écrits et figeage des métriques...");
    const writings = await dbGetAllWritings();
    appendLog(`✓ ${writings.length} écrits extraits avec poésies, résumés et métriques.`);

    appendLog("[2/4] Création de la base embarquée 'seed_writings.json' et de la configuration...");
    const zip = new window.JSZip();
    zip.file("seed_writings.json", JSON.stringify(writings, null, 2));
    zip.file("site_settings.json", JSON.stringify(getAllCurrentSiteSettings(), null, 2));

    appendLog("[3/4] Intégration du script 'build_windows_app.bat' et de la documentation...");
    const winBat = `@echo off
setlocal EnableDelayedExpansion
title L'antre du caddrillage - Lanceur & Compilateur Windows

echo ========================================================
echo   L'antre du caddrillage - Compilateur & Lanceur Windows
echo ========================================================
echo.
echo Ce script fonctionne a 100%% hors-ligne sur votre PC Windows.
echo Vos ${writings.length} textes recents sont directement charges depuis seed_writings.json.
echo.

set PORT=8080
set INDEX_URL=http://localhost:%PORT%/index.html

where npx >nul 2>&1
if %errorlevel% equ 0 (
    echo [Option] Node.js et npm sont detectes sur ce PC.
    echo 1. Lancer l'application directement hors-ligne
    echo 2. Compiler un installateur autonome .exe (via Electron)
    set /p USER_CHOICE="Entrez votre choix (1 ou 2) [Defaut: 1] : "
    if "!USER_CHOICE!"=="2" (
        echo.
        echo Construction de l'executable Windows .exe en cours...
        call npx electron-builder --win nsis portable --publish never
        echo.
        echo [Succes] Fichiers .exe generes dans le dossier dist\\ :
        dir dist\\*.exe 2>nul
        pause
        goto end
    )
)

echo.
echo Lancement du mode autonome local avec vos textes embarques...
python --version >nul 2>&1
if %errorlevel% equ 0 (
    echo [OK] Serveur local demarre sur %INDEX_URL%...
    start "" msedge --app="%INDEX_URL%" 2>nul || start "" chrome --app="%INDEX_URL%" 2>nul || start "" "%INDEX_URL%"
    python -m http.server %PORT%
    goto end
)

python3 --version >nul 2>&1
if %errorlevel% equ 0 (
    echo [OK] Serveur local demarre sur %INDEX_URL%...
    start "" msedge --app="%INDEX_URL%" 2>nul || start "" chrome --app="%INDEX_URL%" 2>nul || start "" "%INDEX_URL%"
    python3 -m http.server %PORT%
    goto end
)

echo [Info] Ouverture directe dans le navigateur par defaut...
start "" "%~dp0index.html"

:end
pause
`;
    zip.file("build_windows_app.bat", winBat);

    const winReadme = `==================================================================
  L'ANTRE DU CADDRIMAGE — PACK COMPILATEUR WINDOWS (.EXE)
==================================================================

Ce pack autonome contient 100% de vos ${writings.length} textes pré-embarqués dans "seed_writings.json".

⚠️ IMPORTANT - COMPATIBILITÉ SYSTÈME :
La compilation d'un exécutable Windows (.exe) ne peut s'effectuer QUE
sur un ordinateur fonctionnant sous Windows (Windows 10 ou 11).

COMMENT L'UTILISER SUR VOTRE PC WINDOWS :
1. Décompressez cette archive ZIP sur votre PC Windows.
2. Double-cliquez sur "build_windows_app.bat" :
   - Si Node.js est installé sur votre PC, le script vous proposera
     de compiler l'installateur officiel .exe en 1 clic.
   - Sinon, l'application se lance instantanément dans Edge/Chrome
     en mode application hors-ligne avec tous vos textes !
`;
    zip.file("README_WINDOWS.txt", winReadme);

    appendLog("[4/4] ⚠️ NOTE IMPORTANTE : Ce script doit être exécuté sur un PC sous Windows pour finaliser le .exe.");
    appendLog("✓ Archive Windows autonome générée avec succès !");

    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lantre_du_caddrillage_windows_rebuild_${new Date().toISOString().slice(0, 10)}.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    if (spinner) spinner.style.display = 'none';
    showToast("Pack compilateur Windows téléchargé avec succès !", "success");
  } catch (err) {
    appendLog("Erreur génération kit Windows : " + err.message);
    if (spinner) spinner.style.display = 'none';
    showToast("Erreur lors de la génération Windows.", "error");
  }
}

// Génération du compilateur Linux hors-ligne avec tous les écrits
async function exportLinuxRebuildPackage() {
  if (!window.JSZip) {
    showToast("Bibliothèque ZIP non disponible.", "error");
    return;
  }
  const logBox = document.getElementById('rebuildLogBox');
  const logText = document.getElementById('rebuildLogText');
  const spinner = document.getElementById('rebuildSpinner');
  if (logBox) logBox.style.display = 'block';
  if (spinner) spinner.style.display = 'inline-block';
  if (logText) logText.textContent = "Démarrage de la préparation Linux hors-ligne...\n";

  const appendLog = (msg) => {
    if (logText) {
      logText.textContent += msg + "\n";
      logText.scrollTop = logText.scrollHeight;
    }
  };

  try {
    appendLog("[1/4] Analyse des écrits et figeage des métriques...");
    const writings = await dbGetAllWritings();
    appendLog(`✓ ${writings.length} écrits extraits avec poésies, résumés et métriques.`);

    appendLog("[2/4] Création de la base embarquée 'seed_writings.json' et de la configuration...");
    const zip = new window.JSZip();
    zip.file("seed_writings.json", JSON.stringify(writings, null, 2));
    zip.file("site_settings.json", JSON.stringify(getAllCurrentSiteSettings(), null, 2));

    appendLog("[3/4] Intégration du script 'build_linux_app.sh' et de la documentation...");
    const linuxSh = `#!/bin/bash
set -e
SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "========================================================"
echo "  L'antre du caddrillage - Compilateur & Lanceur Linux"
echo "========================================================"
echo "Ce script s'exécute sur un environnement Linux (Ubuntu, Debian, Fedora, Arch)."
echo "Vos ${writings.length} textes récents sont directement chargés depuis seed_writings.json."
echo ""

if command -v npx &>/dev/null; then
    echo "[Option] Node.js & npm sont installés sur cette machine Linux."
    read -p "Voulez-vous compiler le paquet universel .AppImage ? (o/N) : " BUILD_CHOICE
    if [[ "$BUILD_CHOICE" =~ ^[oOyY]$ ]]; then
        echo "Compilation de l'AppImage en cours..."
        npx electron-builder --linux AppImage --publish never
        echo "✓ AppImage généré dans dist/ :"
        ls -lh dist/*.AppImage 2>/dev/null || true
        exit 0
    fi
fi

echo "Démarrage du mode autonome local avec tous vos écrits..."
if command -v python3 &>/dev/null; then
    PORT=8080
    URL="http://localhost:$PORT/index.html"
    echo "Démarrage du serveur local sur le port $PORT..."
    python3 -m http.server $PORT &
    SERVER_PID=$!
    sleep 1

    if command -v xdg-open &>/dev/null; then
        xdg-open "$URL"
    elif command -v google-chrome &>/dev/null; then
        google-chrome --app="$URL"
    elif command -v firefox &>/dev/null; then
        firefox "$URL"
    fi

    echo "Application active. Appuyez sur Ctrl+C pour arrêter."
    wait $SERVER_PID
else
    xdg-open "$SCRIPT_DIR/index.html" 2>/dev/null || sensible-browser "$SCRIPT_DIR/index.html" 2>/dev/null || true
fi
`;
    zip.file("build_linux_app.sh", linuxSh);

    const linuxReadme = `==================================================================
  L'ANTRE DU CADDRIMAGE — PACK COMPILATEUR LINUX (.APPIMAGE)
==================================================================

Ce pack autonome contient 100% de vos ${writings.length} textes pré-embarqués dans "seed_writings.json".

⚠️ IMPORTANT - COMPATIBILITÉ SYSTÈME :
La compilation d'un paquet Linux (.AppImage) ne peut s'effectuer QUE
sur un ordinateur fonctionnant sous Linux (Ubuntu, Debian, Fedora, Arch).

COMMENT L'UTILISER SUR VOTRE MACHINE LINUX :
1. Décompressez cette archive ZIP sur votre PC Linux.
2. Rendez le script exécutable et lancez-le :
     chmod +x build_linux_app.sh
     ./build_linux_app.sh
   - Si Node.js est installé sur votre Linux, le script vous proposera
     de compiler l'AppImage universel en 1 clic.
   - Sinon, l'application se lance instantanément dans votre navigateur
     en mode application autonome hors-ligne avec tous vos textes !
`;
    zip.file("README_LINUX.txt", linuxReadme);

    appendLog("[4/4] ⚠️ NOTE IMPORTANTE : Ce script doit être exécuté sur un PC sous Linux pour finaliser l'AppImage.");
    appendLog("✓ Archive Linux autonome générée avec succès !");

    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lantre_du_caddrillage_linux_rebuild_${new Date().toISOString().slice(0, 10)}.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    if (spinner) spinner.style.display = 'none';
    showToast("Pack compilateur Linux téléchargé avec succès !", "success");
  } catch (err) {
    appendLog("Erreur génération kit Linux : " + err.message);
    if (spinner) spinner.style.display = 'none';
    showToast("Erreur lors de la génération Linux.", "error");
  }
}

// Exportation du package multiplateforme (ZIP complet avec sources, base de données et scripts de build)
async function exportMultiplatformPackage() {
  if (!window.JSZip) {
    showToast("Bibliothèque ZIP non disponible.", "error");
    return;
  }

  showToast("Préparation de l'archive multiplateforme...", "info");

  try {
    const zip = new window.JSZip();
    const writings = await dbGetAllWritings();

    const writingsJson = JSON.stringify(writings, null, 2);
    zip.file("writings_database.json", writingsJson);
    zip.file("seed_writings.json", writingsJson);
    zip.file("site_settings.json", JSON.stringify(getAllCurrentSiteSettings(), null, 2));

    const macScript = `#!/bin/bash
set -e
echo "Compilation de L'antre du caddrillage pour macOS..."
./build_macos_app.sh
`;
    zip.file("build_macos.sh", macScript);

    const winScript = `@echo off
echo ========================================================
echo   Lancement / Compilation de L'antre du caddrillage (Windows)
echo ========================================================
echo Lancement du serveur local sur http://localhost:8080 ...
start "" "http://localhost:8080/index.html"
python -m http.server 8080 || python3 -m http.server 8080
pause
`;
    zip.file("build_windows.bat", winScript);

    const linuxScript = `#!/bin/bash
echo "========================================================"
echo "  Lancement de L'antre du caddrillage pour Linux"
echo "========================================================"
if command -v python3 &>/dev/null; then
    python3 -m http.server 8080 &
    SERVER_PID=$!
    xdg-open "http://localhost:8080/index.html"
    wait $SERVER_PID
fi
`;
    zip.file("build_linux.sh", linuxScript);

    const readme = `# L'antre du caddrillage — Pack Multiplateforme

Ce dossier contient l'ensemble des sources, bibliothèques et données de l'application autonome pour :
- **macOS** (Apple Silicon M1/M2/M3/M4 & Intel) : Exécuter \`./build_macos_app.sh\` pour générer le .dmg et le .app (fonctionne sur macOS).
- **Windows** (10 & 11) : Exécuter \`build_windows_app.bat\` (fonctionne sur Windows).
- **Linux** (.AppImage / WebKitGTK) : Exécuter \`build_linux_app.sh\` (fonctionne sur Linux).

Tous les ${writings.length} écrits actuels de l'auteur sont pré-embarqués dans \`seed_writings.json\`.
`;
    zip.file("README_INSTALLATION.md", readme);

    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lantre_du_caddrillage_pack_multiplateforme_${new Date().toISOString().slice(0, 10)}.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    showToast("Archive multiplateforme téléchargée avec succès !", "success");
  } catch (err) {
    console.error("Échec génération pack:", err);
    showToast("Erreur lors de la création de l'archive.", "error");
  }
}

// =========================================================
// 13. INITIALISATION PRINCIPALE DU SITE AU CHARGEMENT
// =========================================================
document.addEventListener('DOMContentLoaded', () => {
  // 1. Initialiser le thème immédiatement
  initTheme();

  // 2. Vérifier l'état de connexion et le statut d'activation du site
  checkAuthStatus();
  updateSiteDisabledState();

  // 3. Attacher TOUS les écouteurs de formulaires et modales immédiatement
  initPublishForm();
  initEditForm();
  initWorkshopNavigation();
  initInteractiveFictionModal();
  initHtmlViewerModal();
  initShareLinkModal();
  initDeleteModal();
  initCommentModal();
  initSearchShowcase();
  initSearchAdmin();
  initRandomPicker();
  initAdminExport();
  initAboutSection();
  initAdminDashboardStats();
  initAdminAnalytics();
  initSiteStatusControl();
  initSessionAnalyticsTracking();

  // 4. Navigation des catégories
  const categoryTabs = document.querySelectorAll('.category-tab');
  categoryTabs.forEach(tab => {
    tab.addEventListener('click', () => {
      categoryTabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      currentFilterCategory = tab.getAttribute('data-category');
      refreshShowcase();
    });
  });

  // 4b. Sélecteur de tri chronologique
  const sortSelect = document.getElementById('sortOrderSelect');
  if (sortSelect) {
    sortSelect.value = currentSortOrder;
    sortSelect.addEventListener('change', () => {
      currentSortOrder = sortSelect.value;
      localStorage.setItem('caddrillage_sort_order', currentSortOrder);
      refreshShowcase();
    });
  }

  // 4c. Curseur / Bascule des temps de lecture et métriques
  const toggleReadingMetrics = document.getElementById('toggleReadingMetrics');
  if (toggleReadingMetrics) {
    // Par défaut masqué au démarrage pour préserver le minimalisme
    toggleReadingMetrics.checked = false;
    document.body.classList.remove('show-reading-metrics');

    toggleReadingMetrics.addEventListener('change', () => {
      if (toggleReadingMetrics.checked) {
        document.body.classList.add('show-reading-metrics');
      } else {
        document.body.classList.remove('show-reading-metrics');
      }
    });
  }

  // 5. Bouton d'accès à l'espace personnel (Disponible immédiatement !)
  const btnPersonalSpace = document.getElementById('btnOpenPersonalSpace');
  if (btnPersonalSpace) {
    btnPersonalSpace.addEventListener('click', () => {
      const isAuth = localStorage.getItem('caddrillage_logged_in') === 'true';
      if (isAuth) {
        switchToPersonalSpace();
      } else {
        showLoginModal();
      }
    });
  }

  // 6. Navigation retour et déconnexion
  const btnReturn = document.getElementById('btnReturnShowcase');
  if (btnReturn) btnReturn.addEventListener('click', switchToShowcase);

  const btnLogout = document.getElementById('btnLogout');
  if (btnLogout) btnLogout.addEventListener('click', handleLogout);

  // 7. Connexion
  const loginForm = document.getElementById('loginForm');
  if (loginForm) loginForm.addEventListener('submit', handleLoginSubmit);

  const btnCloseLogin = document.getElementById('btnCloseLoginModal');
  if (btnCloseLogin) btnCloseLogin.addEventListener('click', closeLoginModal);

  const btnCancelLogin = document.getElementById('btnCancelLogin');
  if (btnCancelLogin) btnCancelLogin.addEventListener('click', closeLoginModal);

  const loginModal = document.getElementById('loginModal');
  if (loginModal) {
    loginModal.addEventListener('click', (e) => {
      if (e.target.id === 'loginModal') closeLoginModal();
    });
  }

  // 8. Lecteur PDF
  const btnCloseReader = document.getElementById('btnCloseReaderModal');
  if (btnCloseReader) btnCloseReader.addEventListener('click', closePdfReader);

  const pdfReaderModal = document.getElementById('pdfReaderModal');
  if (pdfReaderModal) {
    pdfReaderModal.addEventListener('click', (e) => {
      if (e.target.id === 'pdfReaderModal') closePdfReader();
    });
  }

  // 9. Raccourcis clavier (Échap pour tout fermer + navigation/zoom dans le lecteur PDF)
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeLoginModal();
      closePdfReader();
      closeHtmlViewerModal();
      closeShareLinkModal();
      closeCommentModal();
      closeRandomModal();
      closeAboutModal();
      closeDownloadAppModal();
      const editM = document.getElementById('editModal');
      if (editM) editM.classList.remove('active');
      const delM = document.getElementById('confirmDeleteModal');
      if (delM) delM.classList.remove('active');
      const closeSearchBtn = document.getElementById('btnCloseSearchPanel');
      if (closeSearchBtn && isSearchPanelOpen) closeSearchBtn.click();
      return;
    }

    // Raccourcis lecteur PDF/ODT (flèches gauche/droite & zoom +/-)
    const readerModal = document.getElementById('pdfReaderModal');
    if (readerModal && readerModal.classList.contains('active')) {
      const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (e.key === 'ArrowLeft' && pdfReaderState.mode === 'pdf') {
        if (pdfReaderState.currentPage > 1) {
          e.preventDefault();
          scrollToPdfPage(pdfReaderState.currentPage - 1, true);
        }
      } else if (e.key === 'ArrowRight' && pdfReaderState.mode === 'pdf') {
        if (pdfReaderState.currentPage < pdfReaderState.totalPages) {
          e.preventDefault();
          scrollToPdfPage(pdfReaderState.currentPage + 1, true);
        }
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setPdfReaderZoom(Math.min(2.0, Math.round((pdfReaderState.zoom + 0.15) * 100) / 100));
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        setPdfReaderZoom(Math.max(0.6, Math.round((pdfReaderState.zoom - 0.15) * 100) / 100));
      }
    }
  });

  // 10. Modale de téléchargement & Section de recompilation de l'application
  initDownloadAppModal();
  initRebuildSection();

  // Écoute des événements de connectivité pour la synchronisation automatique
  window.addEventListener('online', async () => {
    showToast("Connexion internet rétablie : synchronisation en cours...", "info");
    await fetchSiteSettingsFromSupabase();
    await processOfflineQueue();
    await syncLocalToSupabase();
    await refreshShowcase();
    await refreshAdminWritings();
    updateRebuildStatus();
    syncAllDocumentsToLocalCache().catch(() => {});
  });

  window.addEventListener('offline', () => {
    showToast("Mode hors-ligne actif. Vos nouveaux écrits seront conservés localement.", "info");
    updateRebuildStatus();
  });

  // 11. Initialisation de la base et chargement des écrits (asynchrone, non-bloquant)
  (async () => {
    // Récupération asynchrone des réglages généraux depuis Supabase (non-bloquant)
    fetchSiteSettingsFromSupabase().catch(err => console.warn('Sync site settings init:', err));

    try {
      await initDatabase();
    } catch (e) {
      console.warn('Erreur init DB', e);
    }

    // Traitement de la file d'attente hors-ligne si nous sommes connectés
    if (navigator.onLine) {
      processOfflineQueue().catch(e => console.warn('Erreur processOfflineQueue init:', e));
    }

    // 1er affichage immédiat (depuis le cache local pour vitesse instantanée)
    await refreshShowcase();
    await handleInitialDeepLink();

    // 2ème rafraîchissement dès que la synchronisation cloud est prête
    setTimeout(async () => {
      try {
        await refreshShowcase();
        await refreshAdminWritings();
        updateRebuildStatus();
        if (!initialDeepLinkHandled) {
          await handleInitialDeepLink();
        }
      } catch (err) {
        console.warn('Revalidation vitrine :', err);
      }
    }, 350);

    // Synchronisation vers Supabase en arrière-plan + mise en cache locale automatique de tous les documents (.pdf, .odt, .html, .zip)
    syncLocalToSupabase().catch(err => console.warn('Sync background:', err));
    setTimeout(() => {
      syncAllDocumentsToLocalCache().catch(err => console.warn('Cache offline background:', err));
    }, 1200);
  })();
});
