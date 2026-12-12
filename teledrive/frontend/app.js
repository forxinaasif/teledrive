(() => {
  "use strict";

  const state = {
    view: "my-photos", // 'my-photos' | 'folders' | 'trash' | 'storage'
    layout: localStorage.getItem("teledrive_layout") || "grid",
    sort: "newest",
    search: "",
    currentFolderId: null,
    photos: [],
    folders: [],
    storage: null,
    uploadFiles: [],
    lightboxIndex: -1,
    demoMode: false,
  };

  const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
  const ALLOWED_EXTS = [".jpg", ".jpeg", ".png", ".webp"];
  const DEMO_STORAGE_KEY = "teledrive_mvp_demo_v1";

  const el = {
    sidebar: document.getElementById("sidebar"),
    sidebarBackdrop: document.getElementById("sidebarBackdrop"),
    mobileMenuBtn: document.getElementById("mobileMenuBtn"),
    brandHomeLink: document.getElementById("brandHomeLink"),
    uploadCtaBtn: document.getElementById("uploadCtaBtn"),
    navItems: document.querySelectorAll(".nav-item"),
    navCountPhotos: document.getElementById("navCountPhotos"),
    navCountFolders: document.getElementById("navCountFolders"),
    navCountTrash: document.getElementById("navCountTrash"),
    sidebarStorageUsed: document.getElementById("sidebarStorageUsed"),
    sidebarTelegramStatus: document.getElementById("sidebarTelegramStatus"),
    modePill: document.getElementById("modePill"),
    mvpBanner: document.getElementById("mvpBanner"),
    resetDemoBtn: document.getElementById("resetDemoBtn"),
    tgWarningBanner: document.getElementById("tgWarningBanner"),

    searchInput: document.getElementById("searchInput"),
    clearSearchBtn: document.getElementById("clearSearchBtn"),
    sortSelect: document.getElementById("sortSelect"),
    gridViewBtn: document.getElementById("gridViewBtn"),
    listViewBtn: document.getElementById("listViewBtn"),

    breadcrumbs: document.getElementById("breadcrumbs"),
    itemSummary: document.getElementById("itemSummary"),
    toolbarActions: document.getElementById("toolbarActions"),
    viewContainer: document.getElementById("viewContainer"),

    globalDropOverlay: document.getElementById("globalDropOverlay"),
    uploadModal: document.getElementById("uploadModal"),
    dropZone: document.getElementById("dropZone"),
    fileInput: document.getElementById("fileInput"),
    browseFilesBtn: document.getElementById("browseFilesBtn"),
    uploadFolderSelect: document.getElementById("uploadFolderSelect"),
    uploadQueue: document.getElementById("uploadQueue"),
    startUploadBtn: document.getElementById("startUploadBtn"),

    lightboxModal: document.getElementById("lightboxModal"),
    lightboxFilename: document.getElementById("lightboxFilename"),
    lightboxCounter: document.getElementById("lightboxCounter"),
    lightboxDownloadBtn: document.getElementById("lightboxDownloadBtn"),
    lightboxRenameBtn: document.getElementById("lightboxRenameBtn"),
    lightboxDeleteBtn: document.getElementById("lightboxDeleteBtn"),
    lightboxCloseBtn: document.getElementById("lightboxCloseBtn"),
    lightboxPrevBtn: document.getElementById("lightboxPrevBtn"),
    lightboxNextBtn: document.getElementById("lightboxNextBtn"),
    lightboxImage: document.getElementById("lightboxImage"),
    lightboxSpinner: document.getElementById("lightboxSpinner"),
    lightboxMetadata: document.getElementById("lightboxMetadata"),

    promptModal: document.getElementById("promptModal"),
    promptModalTitle: document.getElementById("promptModalTitle"),
    promptLabel: document.getElementById("promptLabel"),
    promptInput: document.getElementById("promptInput"),
    promptForm: document.getElementById("promptForm"),
    promptSubmitBtn: document.getElementById("promptSubmitBtn"),

    moveModal: document.getElementById("moveModal"),
    moveForm: document.getElementById("moveForm"),
    moveFolderSelect: document.getElementById("moveFolderSelect"),

    confirmModal: document.getElementById("confirmModal"),
    confirmModalTitle: document.getElementById("confirmModalTitle"),
    confirmMessage: document.getElementById("confirmMessage"),
    confirmOkBtn: document.getElementById("confirmOkBtn"),

    contextMenu: document.getElementById("contextMenu"),
    toastContainer: document.getElementById("toastContainer"),
  };

  let promptCallback = null;
  let movePhotoId = null;
  let confirmCallback = null;
  let searchDebounceTimer = null;
  let globalDragCounter = 0;

  // -------------------------------------------------------------------------
  // Browser MVP Demo Store (activated only when FastAPI backend is absent)
  // -------------------------------------------------------------------------

  function makeSvgPhotoDataUrl(title, subtitle, c1, c2, accent) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${c1}"/>
          <stop offset="100%" stop-color="${c2}"/>
        </linearGradient>
      </defs>
      <rect width="1200" height="900" fill="url(#bg)"/>
      <circle cx="920" cy="210" r="130" fill="${accent}" fill-opacity="0.35"/>
      <path d="M0 700 L310 470 L560 630 L850 380 L1200 660 L1200 900 L0 900 Z" fill="#0f172a" fill-opacity="0.22"/>
      <path d="M0 760 L260 580 L540 720 L910 510 L1200 720 L1200 900 L0 900 Z" fill="#0f172a" fill-opacity="0.34"/>
      <rect x="64" y="64" rx="18" width="230" height="44" fill="#ffffff" fill-opacity="0.2"/>
      <text x="86" y="93" fill="#ffffff" font-family="Segoe UI, Arial, sans-serif" font-size="22" font-weight="600">TeleDrive MVP</text>
      <text x="64" y="810" fill="#ffffff" font-family="Segoe UI, Arial, sans-serif" font-size="44" font-weight="700">${title}</text>
      <text x="64" y="852" fill="#e2e8f0" font-family="Segoe UI, Arial, sans-serif" font-size="24">${subtitle}</text>
    </svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  function createSeedDemoData() {
    const f1 = "11111111-1111-4111-8111-111111111101";
    const f2 = "11111111-1111-4111-8111-111111111102";
    const now = Date.now();

    const folders = [
      { id: f1, name: "Travel 2026", parent_id: null, created_at: new Date(now - 86400000 * 5).toISOString(), updated_at: new Date(now - 86400000 * 5).toISOString() },
      { id: f2, name: "Design Assets", parent_id: null, created_at: new Date(now - 86400000 * 3).toISOString(), updated_at: new Date(now - 86400000 * 3).toISOString() },
    ];

    const samples = [
      { id: "p1", name: "alpine-sunrise.jpg", size: 2485120, mime: "image/jpeg", w: 1200, h: 900, folder: f1, msg: 1042, age: 1, c1: "#0ea5e9", c2: "#1d4ed8", ac: "#fde047", sub: "Swiss Alps • 1200×900" },
      { id: "p2", name: "kyoto-dusk.webp", size: 1642000, mime: "image/webp", w: 1200, h: 900, folder: f1, msg: 1043, age: 2, c1: "#ec4899", c2: "#7c3aed", ac: "#fb7185", sub: "Kyoto Evening • 1200×900" },
      { id: "p3", name: "dashboard-mockup.png", size: 3120400, mime: "image/png", w: 1200, h: 900, folder: f2, msg: 1044, age: 3, c1: "#14b8a6", c2: "#0f766e", ac: "#5eead4", sub: "Product UI • 1200×900" },
      { id: "p4", name: "coastal-cliffs.jpg", size: 2890110, mime: "image/jpeg", w: 1200, h: 900, folder: null, msg: 1045, age: 4, c1: "#2563eb", c2: "#0284c7", ac: "#93c5fd", sub: "Pacific Coast • 1200×900" },
      { id: "p5", name: "nordic-aurora.png", size: 4105200, mime: "image/png", w: 1200, h: 900, folder: null, msg: 1046, age: 5, c1: "#059669", c2: "#1e3a8a", ac: "#6ee7b7", sub: "Tromsø Night • 1200×900" },
      { id: "p6", name: "desert-dunes.webp", size: 1920400, mime: "image/webp", w: 1200, h: 900, folder: null, msg: 1047, age: 6, c1: "#f97316", c2: "#b45309", ac: "#fde68a", sub: "Golden Hour • 1200×900" },
    ];

    const photos = samples.map((s) => {
      const dataUrl = makeSvgPhotoDataUrl(s.name, s.sub, s.c1, s.c2, s.ac);
      const ts = new Date(now - s.age * 3600000 * 6).toISOString();
      return {
        id: s.id,
        filename: s.name,
        original_filename: s.name,
        file_size: s.size,
        mime_type: s.mime,
        width: s.w,
        height: s.h,
        telegram_message_id: s.msg,
        telegram_file_id: `demo_${s.id}`,
        telegram_channel_id: "me (Demo)",
        folder_id: s.folder,
        is_trashed: false,
        trashed_at: null,
        created_at: ts,
        updated_at: ts,
        thumbnail_url: dataUrl,
        preview_url: dataUrl,
        download_url: dataUrl,
      };
    });

    return { folders, photos, nextMsgId: 1050 };
  }

  function loadDemoDb() {
    try {
      const raw = localStorage.getItem(DEMO_STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {
      // ignore corrupted localStorage
    }
    const seed = createSeedDemoData();
    saveDemoDb(seed);
    return seed;
  }

  function saveDemoDb(db) {
    try {
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(db));
    } catch (_) {
      // ignore quota limits in local demo mode
    }
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("Failed to read local file"));
      reader.readAsDataURL(file);
    });
  }

  function measureImageDimensions(dataUrl) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => resolve({ width: null, height: null });
      img.src = dataUrl;
    });
  }

  // -------------------------------------------------------------------------
  // Utilities
  // -------------------------------------------------------------------------

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const value = bytes / 1024 ** idx;
    return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
  }

  function formatDate(isoString) {
    if (!isoString) return "—";
    return new Date(isoString).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }

  function formatDateTime(isoString) {
    if (!isoString) return "—";
    return new Date(isoString).toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function isSupportedImageFile(file) {
    if (file.type && ALLOWED_TYPES.has(file.type.toLowerCase())) return true;
    const lower = (file.name || "").toLowerCase();
    return ALLOWED_EXTS.some((ext) => lower.endsWith(ext));
  }

  function showToast(message, type = "info") {
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.textContent = message;
    el.toastContainer.appendChild(toast);
    setTimeout(() => toast.remove(), 3600);
  }

  async function apiFetch(url, options = {}) {
    const response = await fetch(url, options);
    if (response.status === 204) return null;

    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      throw new Error(`Unexpected non-JSON response (${response.status})`);
    }

    const payload = await response.json();
    if (!response.ok) {
      const detail = payload?.detail || payload?.failed?.[0]?.error || `Request failed (${response.status})`;
      throw new Error(detail);
    }
    return payload;
  }

  function createSvgIcon(paths, size = 18) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.9");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    paths.forEach((d) => {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", d);
      svg.appendChild(path);
    });
    return svg;
  }

  function createThreeDotIcon() {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "18");
    svg.setAttribute("height", "18");
    svg.setAttribute("fill", "currentColor");
    [5, 12, 19].forEach((cy) => {
      const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("cx", "12");
      c.setAttribute("cy", String(cy));
      c.setAttribute("r", "1.7");
      svg.appendChild(c);
    });
    return svg;
  }

  // -------------------------------------------------------------------------
  // Data Loading (Live Backend + Automatic MVP Demo Fallback)
  // -------------------------------------------------------------------------

  async function detectBackendAndBootstrap() {
    if (window.location.protocol === "file:") {
      state.demoMode = true;
    } else {
      try {
        await apiFetch("/api/health");
        state.demoMode = false;
      } catch (_) {
        state.demoMode = true;
      }
    }

    el.modePill.classList.toggle("hidden", !state.demoMode);
    el.mvpBanner.classList.toggle("hidden", !state.demoMode);
    await refreshAll();
  }

  async function refreshAll() {
    await Promise.all([loadStorageStats(), loadFolders()]);
    await loadCurrentViewData();
  }

  async function loadStorageStats() {
    if (state.demoMode) {
      const db = loadDemoDb();
      const active = db.photos.filter((p) => !p.is_trashed);
      const trashed = db.photos.filter((p) => p.is_trashed);
      const breakdownMap = new Map();
      active.forEach((p) => {
        const cur = breakdownMap.get(p.mime_type) || { mime_type: p.mime_type, count: 0, total_bytes: 0 };
        cur.count += 1;
        cur.total_bytes += p.file_size;
        breakdownMap.set(p.mime_type, cur);
      });
      const stats = {
        total_photos: db.photos.length,
        active_photos: active.length,
        trashed_photos: trashed.length,
        total_folders: db.folders.length,
        total_bytes: db.photos.reduce((sum, p) => sum + p.file_size, 0),
        trashed_bytes: trashed.reduce((sum, p) => sum + p.file_size, 0),
        telegram_connected: false,
        telegram_target: "me (Demo Sandbox)",
        breakdown: Array.from(breakdownMap.values()).sort((a, b) => b.total_bytes - a.total_bytes),
      };
      applyStorageStats(stats);
      return;
    }

    try {
      const stats = await apiFetch("/api/storage");
      applyStorageStats(stats);
    } catch (err) {
      showToast(`Failed to load storage info: ${err.message}`, "error");
    }
  }

  function applyStorageStats(stats) {
    state.storage = stats;
    el.navCountPhotos.textContent = String(stats.active_photos);
    el.navCountFolders.textContent = String(stats.total_folders);
    el.navCountTrash.textContent = String(stats.trashed_photos);
    el.sidebarStorageUsed.textContent = `${formatBytes(stats.total_bytes)} used`;

    const statusText = el.sidebarTelegramStatus.querySelector(".status-text");
    if (state.demoMode) {
      el.sidebarTelegramStatus.classList.remove("online");
      el.sidebarTelegramStatus.classList.add("offline");
      statusText.textContent = "Preview Mode";
      el.tgWarningBanner.classList.add("hidden");
    } else if (stats.telegram_connected) {
      el.sidebarTelegramStatus.classList.remove("offline");
      el.sidebarTelegramStatus.classList.add("online");
      statusText.textContent = "Telegram Online";
      el.tgWarningBanner.classList.add("hidden");
    } else {
      el.sidebarTelegramStatus.classList.remove("online");
      el.sidebarTelegramStatus.classList.add("offline");
      statusText.textContent = "Auth Required";
      el.tgWarningBanner.classList.remove("hidden");
    }
  }

  async function loadFolders() {
    if (state.demoMode) {
      const db = loadDemoDb();
      state.folders = db.folders
        .map((f) => ({
          ...f,
          photo_count: db.photos.filter((p) => !p.is_trashed && p.folder_id === f.id).length,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      populateFolderSelects();
      return;
    }

    try {
      state.folders = await apiFetch("/api/folders");
      populateFolderSelects();
    } catch (err) {
      showToast(`Failed to load folders: ${err.message}`, "error");
    }
  }

  async function loadCurrentViewData() {
    if (state.view === "storage") {
      render();
      return;
    }

    if (state.demoMode) {
      const db = loadDemoDb();
      const folderMap = new Map(db.folders.map((f) => [f.id, f.name]));
      const query = state.search.trim().toLowerCase();

      let list = db.photos
        .filter((p) => (state.view === "trash" ? p.is_trashed : !p.is_trashed))
        .map((p) => ({ ...p, folder_name: p.folder_id ? folderMap.get(p.folder_id) || null : null }));

      if (query) {
        list = list.filter((p) => p.filename.toLowerCase().includes(query));
      } else if (state.view === "folders") {
        list = list.filter((p) => (p.folder_id || null) === (state.currentFolderId || null));
      }

      const sorters = {
        newest: (a, b) => new Date(b.created_at) - new Date(a.created_at),
        oldest: (a, b) => new Date(a.created_at) - new Date(b.created_at),
        name_asc: (a, b) => a.filename.localeCompare(b.filename),
        name_desc: (a, b) => b.filename.localeCompare(a.filename),
        size_desc: (a, b) => b.file_size - a.file_size,
      };
      list.sort(sorters[state.sort] || sorters.newest);
      state.photos = list;
      render();
      return;
    }

    const params = new URLSearchParams();
    params.set("sort", state.sort);

    if (state.search.trim()) {
      params.set("q", state.search.trim());
    }

    if (state.view === "trash") {
      params.set("trashed", "true");
    } else if (state.view === "folders") {
      params.set("trashed", "false");
      if (!state.search.trim()) {
        params.set("folder_id", state.currentFolderId || "root");
      }
    } else {
      params.set("trashed", "false");
    }

    try {
      state.photos = await apiFetch(`/api/photos?${params.toString()}`);
      render();
    } catch (err) {
      showToast(`Failed to load photos: ${err.message}`, "error");
    }
  }

  function populateFolderSelects() {
    const buildPathLabel = (folder) => {
      const names = [folder.name];
      let cursor = folder;
      let guard = 0;
      while (cursor.parent_id && guard < 20) {
        const parent = state.folders.find((f) => f.id === cursor.parent_id);
        if (!parent) break;
        names.unshift(parent.name);
        cursor = parent;
        guard += 1;
      }
      return names.join(" / ");
    };

    const sorted = [...state.folders]
      .map((f) => ({ id: f.id, label: buildPathLabel(f) }))
      .sort((a, b) => a.label.localeCompare(b.label));

    [el.uploadFolderSelect, el.moveFolderSelect].forEach((select) => {
      const prev = select.value;
      select.innerHTML = "";
      const rootOpt = document.createElement("option");
      rootOpt.value = "";
      rootOpt.textContent = "My Photos (Root)";
      select.appendChild(rootOpt);

      sorted.forEach((item) => {
        const opt = document.createElement("option");
        opt.value = item.id;
        opt.textContent = item.label;
        select.appendChild(opt);
      });

      if (prev && sorted.some((s) => s.id === prev)) {
        select.value = prev;
      }
    });
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  function render() {
    renderBreadcrumbs();
    renderToolbarActions();

    if (state.view === "storage") {
      el.itemSummary.textContent = "Cloud storage breakdown";
      renderStorageView();
      return;
    }

    const childFolders =
      state.view === "folders" && !state.search.trim()
        ? state.folders.filter((f) => (f.parent_id || null) === (state.currentFolderId || null))
        : [];

    const summaryParts = [];
    if (childFolders.length > 0) {
      summaryParts.push(`${childFolders.length} folder${childFolders.length === 1 ? "" : "s"}`);
    }
    summaryParts.push(`${state.photos.length} photo${state.photos.length === 1 ? "" : "s"}`);
    el.itemSummary.textContent = summaryParts.join(" • ");

    el.viewContainer.innerHTML = "";

    if (childFolders.length > 0) {
      const heading = document.createElement("h3");
      heading.className = "section-heading";
      heading.textContent = "Folders";
      el.viewContainer.appendChild(heading);

      const foldersGrid = document.createElement("div");
      foldersGrid.className = "folders-grid";
      childFolders.forEach((folder) => foldersGrid.appendChild(buildFolderCard(folder)));
      el.viewContainer.appendChild(foldersGrid);
    }

    if (state.photos.length === 0 && childFolders.length === 0) {
      el.viewContainer.appendChild(buildEmptyState());
      return;
    }

    if (state.photos.length > 0) {
      if (childFolders.length > 0) {
        const heading = document.createElement("h3");
        heading.className = "section-heading";
        heading.textContent = "Photos";
        el.viewContainer.appendChild(heading);
      }

      if (state.layout === "grid") {
        el.viewContainer.appendChild(buildPhotoGrid(state.photos));
      } else {
        el.viewContainer.appendChild(buildPhotoTable(state.photos));
      }
    }
  }

  function renderBreadcrumbs() {
    el.breadcrumbs.innerHTML = "";

    if (state.search.trim()) {
      const span = document.createElement("span");
      span.className = "crumb-current";
      span.textContent = `Search results for "${state.search.trim()}"`;
      el.breadcrumbs.appendChild(span);
      return;
    }

    if (state.view === "my-photos") {
      const span = document.createElement("span");
      span.className = "crumb-current";
      span.textContent = "My Photos";
      el.breadcrumbs.appendChild(span);
      return;
    }

    if (state.view === "trash") {
      const span = document.createElement("span");
      span.className = "crumb-current";
      span.textContent = "Trash";
      el.breadcrumbs.appendChild(span);
      return;
    }

    if (state.view === "storage") {
      const span = document.createElement("span");
      span.className = "crumb-current";
      span.textContent = "Storage Info";
      el.breadcrumbs.appendChild(span);
      return;
    }

    const trail = [];
    let cursorId = state.currentFolderId;
    let guard = 0;
    while (cursorId && guard < 20) {
      const folder = state.folders.find((f) => f.id === cursorId);
      if (!folder) break;
      trail.unshift(folder);
      cursorId = folder.parent_id;
      guard += 1;
    }

    const rootBtn = document.createElement("button");
    rootBtn.type = "button";
    rootBtn.className = trail.length === 0 ? "crumb-btn crumb-current" : "crumb-btn";
    rootBtn.textContent = "Folders";
    rootBtn.addEventListener("click", () => {
      state.currentFolderId = null;
      loadCurrentViewData();
    });
    el.breadcrumbs.appendChild(rootBtn);

    trail.forEach((folder, idx) => {
      const sep = document.createElement("span");
      sep.className = "crumb-sep";
      sep.textContent = "/";
      el.breadcrumbs.appendChild(sep);

      const isLast = idx === trail.length - 1;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = isLast ? "crumb-btn crumb-current" : "crumb-btn";
      btn.textContent = folder.name;
      if (!isLast) {
        btn.addEventListener("click", () => {
          state.currentFolderId = folder.id;
          loadCurrentViewData();
        });
      }
      el.breadcrumbs.appendChild(btn);
    });
  }

  function renderToolbarActions() {
    el.toolbarActions.innerHTML = "";

    if (state.view === "folders") {
      const newFolderBtn = document.createElement("button");
      newFolderBtn.type = "button";
      newFolderBtn.className = "btn btn-secondary";
      newFolderBtn.textContent = "+ New Folder";
      newFolderBtn.addEventListener("click", () => openCreateFolderPrompt());
      el.toolbarActions.appendChild(newFolderBtn);
    }

    if (state.view === "trash" && state.photos.length > 0) {
      const emptyBtn = document.createElement("button");
      emptyBtn.type = "button";
      emptyBtn.className = "btn btn-danger";
      emptyBtn.textContent = "Empty Trash";
      emptyBtn.addEventListener("click", () => confirmEmptyTrash());
      el.toolbarActions.appendChild(emptyBtn);
    }
  }

  function buildFolderCard(folder) {
    const card = document.createElement("div");
    card.className = "folder-card";
    card.addEventListener("click", () => {
      state.currentFolderId = folder.id;
      loadCurrentViewData();
    });

    const icon = document.createElement("span");
    icon.className = "folder-icon";
    icon.appendChild(
      createSvgIcon(["M3 6.5A2.5 2.5 0 0 1 5.5 4h4.2l2 2.5h6.8A2.5 2.5 0 0 1 21 9v8.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-11Z"], 22)
    );

    const meta = document.createElement("div");
    meta.className = "folder-meta";

    const name = document.createElement("div");
    name.className = "folder-name";
    name.textContent = folder.name;
    name.title = folder.name;

    const count = document.createElement("div");
    count.className = "folder-count";
    count.textContent = `${folder.photo_count} photo${folder.photo_count === 1 ? "" : "s"}`;

    meta.appendChild(name);
    meta.appendChild(count);

    const menuBtn = document.createElement("button");
    menuBtn.type = "button";
    menuBtn.className = "menu-trigger-btn";
    menuBtn.setAttribute("aria-label", `Actions for folder ${folder.name}`);
    menuBtn.appendChild(createThreeDotIcon());
    menuBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openFolderContextMenu(e.currentTarget, folder);
    });

    card.appendChild(icon);
    card.appendChild(meta);
    card.appendChild(menuBtn);
    return card;
  }

  function buildPhotoGrid(photos) {
    const grid = document.createElement("div");
    grid.className = "photo-grid";

    photos.forEach((photo, idx) => {
      const card = document.createElement("article");
      card.className = "photo-card";

      const thumbWrap = document.createElement("div");
      thumbWrap.className = "photo-thumb-wrap";
      thumbWrap.addEventListener("click", () => openLightbox(idx));

      const img = document.createElement("img");
      img.src = photo.thumbnail_url;
      img.alt = photo.filename;
      img.loading = "lazy";
      thumbWrap.appendChild(img);

      const hoverActions = document.createElement("div");
      hoverActions.className = "photo-hover-actions";

      const dlBtn = document.createElement("a");
      dlBtn.className = "thumb-action-pill";
      dlBtn.href = photo.download_url;
      dlBtn.download = photo.filename;
      dlBtn.title = "Download original";
      dlBtn.addEventListener("click", (e) => e.stopPropagation());
      dlBtn.appendChild(createSvgIcon(["M12 4v12", "m12 16-4.5-4.5", "M12 16l4.5-4.5", "M5 20h14"], 15));
      hoverActions.appendChild(dlBtn);
      thumbWrap.appendChild(hoverActions);

      const footer = document.createElement("div");
      footer.className = "photo-card-footer";

      const textWrap = document.createElement("div");
      textWrap.className = "photo-card-text";
      textWrap.addEventListener("click", () => openLightbox(idx));

      const nameEl = document.createElement("div");
      nameEl.className = "photo-card-name";
      nameEl.textContent = photo.filename;
      nameEl.title = photo.filename;

      const subEl = document.createElement("div");
      subEl.className = "photo-card-sub";
      const dims = photo.width && photo.height ? ` • ${photo.width}×${photo.height}` : "";
      subEl.textContent = `${formatBytes(photo.file_size)}${dims}`;

      textWrap.appendChild(nameEl);
      textWrap.appendChild(subEl);

      const menuBtn = document.createElement("button");
      menuBtn.type = "button";
      menuBtn.className = "menu-trigger-btn";
      menuBtn.setAttribute("aria-label", `More actions for ${photo.filename}`);
      menuBtn.appendChild(createThreeDotIcon());
      menuBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openPhotoContextMenu(e.currentTarget, photo, idx);
      });

      footer.appendChild(textWrap);
      footer.appendChild(menuBtn);
      card.appendChild(thumbWrap);
      card.appendChild(footer);
      grid.appendChild(card);
    });

    return grid;
  }

  function buildPhotoTable(photos) {
    const wrap = document.createElement("div");
    wrap.className = "photo-table-wrap";

    const table = document.createElement("table");
    table.className = "photo-table";

    const thead = document.createElement("thead");
    thead.innerHTML = `
      <tr>
        <th>Name</th>
        <th>Size</th>
        <th>Date Uploaded</th>
        <th style="text-align:right">Actions</th>
      </tr>
    `;
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    photos.forEach((photo, idx) => {
      const tr = document.createElement("tr");

      const tdName = document.createElement("td");
      const nameCell = document.createElement("div");
      nameCell.className = "table-name-cell";
      nameCell.addEventListener("click", () => openLightbox(idx));

      const img = document.createElement("img");
      img.className = "table-thumb";
      img.src = photo.thumbnail_url;
      img.alt = photo.filename;
      img.loading = "lazy";

      const nameSpan = document.createElement("span");
      nameSpan.className = "table-filename";
      nameSpan.textContent = photo.filename;

      nameCell.appendChild(img);
      nameCell.appendChild(nameSpan);
      tdName.appendChild(nameCell);

      const tdSize = document.createElement("td");
      tdSize.textContent = formatBytes(photo.file_size);

      const tdDate = document.createElement("td");
      tdDate.textContent = formatDate(photo.created_at);
      tdDate.title = formatDateTime(photo.created_at);

      const tdActions = document.createElement("td");
      const actionsWrap = document.createElement("div");
      actionsWrap.className = "table-actions-cell";

      const dlLink = document.createElement("a");
      dlLink.className = "icon-btn";
      dlLink.href = photo.download_url;
      dlLink.download = photo.filename;
      dlLink.title = "Download original";
      dlLink.appendChild(createSvgIcon(["M12 4v12", "m12 16-4.5-4.5", "M12 16l4.5-4.5", "M5 20h14"], 17));

      const menuBtn = document.createElement("button");
      menuBtn.type = "button";
      menuBtn.className = "menu-trigger-btn";
      menuBtn.setAttribute("aria-label", `More actions for ${photo.filename}`);
      menuBtn.appendChild(createThreeDotIcon());
      menuBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openPhotoContextMenu(e.currentTarget, photo, idx);
      });

      actionsWrap.appendChild(dlLink);
      actionsWrap.appendChild(menuBtn);
      tdActions.appendChild(actionsWrap);

      tr.appendChild(tdName);
      tr.appendChild(tdSize);
      tr.appendChild(tdDate);
      tr.appendChild(tdActions);
      tbody.appendChild(tr);
    });

    table.appendChild(tbody);
    wrap.appendChild(table);
    return wrap;
  }

  function buildEmptyState() {
    const box = document.createElement("div");
    box.className = "empty-state";

    const icon = document.createElement("div");
    icon.className = "empty-state-icon";
    icon.appendChild(createSvgIcon(["M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6Z", "m20 15-4.5-4.5L7 19"], 30));

    const h3 = document.createElement("h3");
    const p = document.createElement("p");

    if (state.search.trim()) {
      h3.textContent = "No matching photos";
      p.textContent = `No photos matched "${state.search.trim()}". Try a different filename.`;
    } else if (state.view === "trash") {
      h3.textContent = "Trash is empty";
      p.textContent = "Photos moved to Trash appear here until you restore or permanently delete them.";
    } else if (state.view === "folders") {
      h3.textContent = "This folder is empty";
      p.textContent = "Upload photos directly into this folder or create nested subfolders.";
    } else {
      h3.textContent = "Your TeleDrive is ready";
      p.textContent = "Upload your first photo or drag and drop images anywhere to store them at original quality on Telegram.";
    }

    box.appendChild(icon);
    box.appendChild(h3);
    box.appendChild(p);

    if (!state.search.trim() && state.view !== "trash") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-primary";
      btn.textContent = "+ Upload Photo";
      btn.addEventListener("click", () => openUploadModal());
      box.appendChild(btn);
    }

    return box;
  }

  function renderStorageView() {
    el.viewContainer.innerHTML = "";
    const stats = state.storage;
    if (!stats) return;

    const dash = document.createElement("div");
    dash.className = "storage-dashboard";

    const tiles = [
      { label: "Total Cloud Capacity", value: "Unlimited (Telegram)" },
      { label: "Active Photos", value: String(stats.active_photos) },
      { label: "Total Storage Used", value: formatBytes(stats.total_bytes) },
      { label: "Folders Created", value: String(stats.total_folders) },
      { label: "Photos in Trash", value: `${stats.trashed_photos} (${formatBytes(stats.trashed_bytes)})` },
      { label: "Telegram Target", value: stats.telegram_target },
    ];

    const grid = document.createElement("div");
    grid.className = "stats-grid";
    tiles.forEach((tile) => {
      const card = document.createElement("div");
      card.className = "stat-tile";
      const lbl = document.createElement("div");
      lbl.className = "stat-tile-label";
      lbl.textContent = tile.label;
      const val = document.createElement("div");
      val.className = "stat-tile-value";
      val.textContent = tile.value;
      card.appendChild(lbl);
      card.appendChild(val);
      grid.appendChild(card);
    });
    dash.appendChild(grid);

    const breakdownCard = document.createElement("div");
    breakdownCard.className = "breakdown-card";
    const h3 = document.createElement("h3");
    h3.textContent = "Usage by File Type";
    breakdownCard.appendChild(h3);

    if (stats.breakdown.length === 0) {
      const empty = document.createElement("p");
      empty.style.color = "var(--text-secondary)";
      empty.textContent = "No active photos stored yet.";
      breakdownCard.appendChild(empty);
    } else {
      const maxBytes = Math.max(...stats.breakdown.map((b) => b.total_bytes), 1);
      stats.breakdown.forEach((item) => {
        const row = document.createElement("div");
        row.className = "breakdown-row";

        const label = document.createElement("span");
        label.textContent = `${item.mime_type} (${item.count})`;

        const track = document.createElement("div");
        track.className = "breakdown-bar-track";
        const fill = document.createElement("div");
        fill.className = "breakdown-bar-fill";
        fill.style.width = `${Math.max(4, Math.round((item.total_bytes / maxBytes) * 100))}%`;
        track.appendChild(fill);

        const size = document.createElement("span");
        size.style.textAlign = "right";
        size.style.color = "var(--text-secondary)";
        size.textContent = formatBytes(item.total_bytes);

        row.appendChild(label);
        row.appendChild(track);
        row.appendChild(size);
        breakdownCard.appendChild(row);
      });
    }

    dash.appendChild(breakdownCard);
    el.viewContainer.appendChild(dash);
  }

  // -------------------------------------------------------------------------
  // 3-Dot Context Menu
  // -------------------------------------------------------------------------

  function positionContextMenu(anchorEl) {
    const rect = anchorEl.getBoundingClientRect();
    el.contextMenu.classList.remove("hidden");
    const menuRect = el.contextMenu.getBoundingClientRect();

    let top = rect.bottom + 6;
    let left = rect.right - menuRect.width;

    if (top + menuRect.height > window.innerHeight - 12) {
      top = rect.top - menuRect.height - 6;
    }
    if (left < 12) left = 12;
    if (left + menuRect.width > window.innerWidth - 12) {
      left = window.innerWidth - menuRect.width - 12;
    }

    el.contextMenu.style.top = `${Math.max(12, top)}px`;
    el.contextMenu.style.left = `${left}px`;
  }

  function closeContextMenu() {
    el.contextMenu.classList.add("hidden");
    el.contextMenu.innerHTML = "";
  }

  function addMenuButton(label, onClick, isDanger = false) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = isDanger ? "context-menu-item danger" : "context-menu-item";
    btn.textContent = label;
    btn.addEventListener("click", () => {
      closeContextMenu();
      onClick();
    });
    el.contextMenu.appendChild(btn);
  }

  function addMenuDivider() {
    const div = document.createElement("div");
    div.className = "context-menu-divider";
    el.contextMenu.appendChild(div);
  }

  function openPhotoContextMenu(anchorEl, photo, index) {
    el.contextMenu.innerHTML = "";

    addMenuButton("Preview full resolution", () => openLightbox(index));

    const dlLink = document.createElement("a");
    dlLink.className = "context-menu-item";
    dlLink.href = photo.download_url;
    dlLink.download = photo.filename;
    dlLink.textContent = "Download original";
    dlLink.addEventListener("click", () => closeContextMenu());
    el.contextMenu.appendChild(dlLink);

    addMenuDivider();
    addMenuButton("Rename", () => openRenamePhotoPrompt(photo));
    addMenuButton("Move to folder", () => openMovePhotoModal(photo));
    addMenuDivider();

    if (photo.is_trashed) {
      addMenuButton("Restore photo", () => restorePhoto(photo));
      addMenuButton("Delete permanently", () => confirmDeletePhoto(photo), true);
    } else {
      addMenuButton("Move to Trash", () => trashPhoto(photo));
      addMenuButton("Delete permanently", () => confirmDeletePhoto(photo), true);
    }

    positionContextMenu(anchorEl);
  }

  function openFolderContextMenu(anchorEl, folder) {
    el.contextMenu.innerHTML = "";
    addMenuButton("Open folder", () => {
      state.currentFolderId = folder.id;
      loadCurrentViewData();
    });
    addMenuButton("Rename folder", () => openRenameFolderPrompt(folder));
    addMenuDivider();
    addMenuButton("Delete folder", () => confirmDeleteFolder(folder), true);
    positionContextMenu(anchorEl);
  }

  // -------------------------------------------------------------------------
  // Upload Modal & Drag/Drop
  // -------------------------------------------------------------------------

  function openUploadModal(preloadedFiles = []) {
    state.uploadFiles = [];
    if (state.view === "folders" && state.currentFolderId) {
      el.uploadFolderSelect.value = state.currentFolderId;
    } else {
      el.uploadFolderSelect.value = "";
    }
    el.uploadQueue.innerHTML = "";
    el.uploadQueue.classList.add("hidden");
    el.startUploadBtn.disabled = true;
    el.startUploadBtn.textContent = "Upload Photos";
    el.uploadModal.classList.remove("hidden");

    if (preloadedFiles.length > 0) {
      queueUploadFiles(preloadedFiles);
    }
  }

  function queueUploadFiles(fileList) {
    const incoming = Array.from(fileList);
    let rejected = 0;

    incoming.forEach((file) => {
      if (!isSupportedImageFile(file)) {
        rejected += 1;
        return;
      }
      state.uploadFiles.push({ file, status: "Pending", stateClass: "" });
    });

    if (rejected > 0) {
      showToast(`Skipped ${rejected} unsupported file(s). Only JPG, PNG, and WEBP are allowed.`, "error");
    }

    renderUploadQueue();
  }

  function renderUploadQueue() {
    el.uploadQueue.innerHTML = "";
    if (state.uploadFiles.length === 0) {
      el.uploadQueue.classList.add("hidden");
      el.startUploadBtn.disabled = true;
      return;
    }

    el.uploadQueue.classList.remove("hidden");
    el.startUploadBtn.disabled = false;

    state.uploadFiles.forEach((item) => {
      const row = document.createElement("div");
      row.className = "queue-item";

      const thumb = document.createElement("img");
      thumb.className = "queue-thumb";
      thumb.alt = item.file.name;
      const objUrl = URL.createObjectURL(item.file);
      thumb.src = objUrl;
      thumb.onload = () => URL.revokeObjectURL(objUrl);

      const info = document.createElement("div");
      info.className = "queue-info";
      const name = document.createElement("div");
      name.className = "queue-name";
      name.textContent = item.file.name;
      const size = document.createElement("div");
      size.className = "queue-size";
      size.textContent = formatBytes(item.file.size);
      info.appendChild(name);
      info.appendChild(size);

      const status = document.createElement("span");
      status.className = `queue-status ${item.stateClass}`;
      status.textContent = item.status;

      row.appendChild(thumb);
      row.appendChild(info);
      row.appendChild(status);
      el.uploadQueue.appendChild(row);
    });
  }

  async function runUploadQueue() {
    if (state.uploadFiles.length === 0) return;
    el.startUploadBtn.disabled = true;
    el.startUploadBtn.textContent = state.demoMode ? "Saving to MVP Preview..." : "Uploading to Telegram...";

    const targetFolder = el.uploadFolderSelect.value || null;
    let successCount = 0;

    if (state.demoMode) {
      const db = loadDemoDb();
      for (const item of state.uploadFiles) {
        item.status = "Processing...";
        renderUploadQueue();
        try {
          const dataUrl = await readFileAsDataUrl(item.file);
          const dims = await measureImageDimensions(dataUrl);
          const nowIso = new Date().toISOString();
          const msgId = db.nextMsgId || 1050;
          db.nextMsgId = msgId + 1;
          const id = crypto.randomUUID ? crypto.randomUUID() : `p_${Date.now()}_${Math.random()}`;
          db.photos.unshift({
            id,
            filename: item.file.name,
            original_filename: item.file.name,
            file_size: item.file.size,
            mime_type: item.file.type || "image/jpeg",
            width: dims.width,
            height: dims.height,
            telegram_message_id: msgId,
            telegram_file_id: `demo_${id}`,
            telegram_channel_id: "me (Demo)",
            folder_id: targetFolder,
            is_trashed: false,
            trashed_at: null,
            created_at: nowIso,
            updated_at: nowIso,
            thumbnail_url: dataUrl,
            preview_url: dataUrl,
            download_url: dataUrl,
          });
          item.status = "Saved";
          item.stateClass = "done";
          successCount += 1;
        } catch (err) {
          item.status = err.message;
          item.stateClass = "error";
        }
        renderUploadQueue();
      }
      saveDemoDb(db);
    } else {
      for (const item of state.uploadFiles) {
        item.status = "Uploading...";
        item.stateClass = "";
        renderUploadQueue();

        const formData = new FormData();
        formData.append("files", item.file);
        if (targetFolder) formData.append("folder_id", targetFolder);

        try {
          const res = await apiFetch("/api/photos/upload", { method: "POST", body: formData });
          if (res.uploaded && res.uploaded.length > 0) {
            item.status = "Uploaded";
            item.stateClass = "done";
            successCount += 1;
          } else {
            item.status = res.failed?.[0]?.error || "Failed";
            item.stateClass = "error";
          }
        } catch (err) {
          item.status = err.message;
          item.stateClass = "error";
        }
        renderUploadQueue();
      }
    }

    await refreshAll();

    if (successCount === state.uploadFiles.length) {
      showToast(
        `Uploaded ${successCount} photo${successCount === 1 ? "" : "s"}${state.demoMode ? " (MVP Preview)" : " to Telegram Cloud"}.`,
        "success"
      );
      setTimeout(() => el.uploadModal.classList.add("hidden"), 450);
    } else {
      el.startUploadBtn.textContent = "Done";
      showToast(`Uploaded ${successCount} of ${state.uploadFiles.length} photos.`, successCount > 0 ? "info" : "error");
    }
  }

  // -------------------------------------------------------------------------
  // Lightbox Modal
  // -------------------------------------------------------------------------

  function openLightbox(index) {
    if (index < 0 || index >= state.photos.length) return;
    state.lightboxIndex = index;
    const photo = state.photos[index];

    el.lightboxModal.classList.remove("hidden");
    el.lightboxFilename.textContent = photo.filename;
    el.lightboxCounter.textContent = `${index + 1} / ${state.photos.length}`;
    el.lightboxDownloadBtn.href = photo.download_url;
    el.lightboxDownloadBtn.download = photo.filename;

    el.lightboxPrevBtn.style.visibility = index > 0 ? "visible" : "hidden";
    el.lightboxNextBtn.style.visibility = index < state.photos.length - 1 ? "visible" : "hidden";

    el.lightboxMetadata.innerHTML = "";
    const details = [
      ["File name", photo.filename],
      ["Original name", photo.original_filename],
      ["Dimensions", photo.width && photo.height ? `${photo.width} × ${photo.height} px` : "Unknown"],
      ["File size", formatBytes(photo.file_size)],
      ["Format", photo.mime_type],
      ["Folder", photo.folder_name || "My Photos (Root)"],
      ["Uploaded", formatDateTime(photo.created_at)],
      ["Telegram Msg ID", `#${photo.telegram_message_id}`],
      ["Telegram Target", photo.telegram_channel_id],
    ];
    details.forEach(([k, v]) => {
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = v;
      el.lightboxMetadata.appendChild(dt);
      el.lightboxMetadata.appendChild(dd);
    });

    el.lightboxSpinner.classList.remove("hidden");
    el.lightboxImage.style.opacity = "0.25";
    el.lightboxImage.alt = photo.filename;
    el.lightboxImage.onload = () => {
      el.lightboxSpinner.classList.add("hidden");
      el.lightboxImage.style.opacity = "1";
    };
    el.lightboxImage.onerror = () => {
      el.lightboxSpinner.classList.add("hidden");
      el.lightboxImage.style.opacity = "1";
      showToast("Failed to stream full-resolution image.", "error");
    };
    el.lightboxImage.src = photo.preview_url;
  }

  function closeLightbox() {
    el.lightboxModal.classList.add("hidden");
    el.lightboxImage.src = "";
    state.lightboxIndex = -1;
  }

  // -------------------------------------------------------------------------
  // Photo & Folder Mutations
  // -------------------------------------------------------------------------

  function openPromptModal({ title, label, initialValue, submitLabel, onSubmit }) {
    el.promptModalTitle.textContent = title;
    el.promptLabel.textContent = label;
    el.promptInput.value = initialValue || "";
    el.promptSubmitBtn.textContent = submitLabel || "Save";
    promptCallback = onSubmit;
    el.promptModal.classList.remove("hidden");
    setTimeout(() => {
      el.promptInput.focus();
      el.promptInput.select();
    }, 30);
  }

  function openConfirmModal({ title, message, okLabel, onConfirm }) {
    el.confirmModalTitle.textContent = title;
    el.confirmMessage.textContent = message;
    el.confirmOkBtn.textContent = okLabel || "Delete";
    confirmCallback = onConfirm;
    el.confirmModal.classList.remove("hidden");
  }

  function openRenamePhotoPrompt(photo) {
    openPromptModal({
      title: "Rename Photo",
      label: "Display filename",
      initialValue: photo.filename,
      submitLabel: "Rename",
      onSubmit: async (newName) => {
        let updatedName = newName;
        if (state.demoMode) {
          const db = loadDemoDb();
          const target = db.photos.find((p) => p.id === photo.id);
          if (target) {
            if (!newName.includes(".") && target.filename.includes(".")) {
              updatedName = `${newName}.${target.filename.split(".").pop()}`;
            }
            target.filename = updatedName;
            target.updated_at = new Date().toISOString();
            saveDemoDb(db);
          }
        } else {
          const updated = await apiFetch(`/api/photos/${photo.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ filename: newName }),
          });
          updatedName = updated.filename;
        }
        showToast(`Renamed to "${updatedName}".`, "success");
        await loadCurrentViewData();
        if (state.lightboxIndex >= 0) {
          const idx = state.photos.findIndex((p) => p.id === photo.id);
          if (idx >= 0) openLightbox(idx);
        }
      },
    });
  }

  function openMovePhotoModal(photo) {
    movePhotoId = photo.id;
    el.moveFolderSelect.value = photo.folder_id || "";
    el.moveModal.classList.remove("hidden");
  }

  async function trashPhoto(photo) {
    try {
      if (state.demoMode) {
        const db = loadDemoDb();
        const target = db.photos.find((p) => p.id === photo.id);
        if (target) {
          target.is_trashed = true;
          target.trashed_at = new Date().toISOString();
          saveDemoDb(db);
        }
      } else {
        await apiFetch(`/api/photos/${photo.id}/trash`, { method: "POST" });
      }
      showToast(`Moved "${photo.filename}" to Trash.`, "info");
      if (state.lightboxIndex >= 0) closeLightbox();
      await refreshAll();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function restorePhoto(photo) {
    try {
      if (state.demoMode) {
        const db = loadDemoDb();
        const target = db.photos.find((p) => p.id === photo.id);
        if (target) {
          target.is_trashed = false;
          target.trashed_at = null;
          saveDemoDb(db);
        }
      } else {
        await apiFetch(`/api/photos/${photo.id}/restore`, { method: "POST" });
      }
      showToast(`Restored "${photo.filename}".`, "success");
      await refreshAll();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function confirmDeletePhoto(photo) {
    openConfirmModal({
      title: "Delete Photo Permanently",
      message: `Are you sure you want to permanently delete "${photo.filename}"? This removes the photo from Telegram and PostgreSQL and cannot be undone.`,
      okLabel: "Delete Forever",
      onConfirm: async () => {
        if (state.demoMode) {
          const db = loadDemoDb();
          db.photos = db.photos.filter((p) => p.id !== photo.id);
          saveDemoDb(db);
        } else {
          await apiFetch(`/api/photos/${photo.id}`, { method: "DELETE" });
        }
        showToast(`Deleted "${photo.filename}".`, "success");
        if (state.lightboxIndex >= 0) closeLightbox();
        await refreshAll();
      },
    });
  }

  function confirmEmptyTrash() {
    openConfirmModal({
      title: "Empty Trash",
      message: `Permanently delete all ${state.photos.length} photo(s) in Trash?`,
      okLabel: "Empty Trash",
      onConfirm: async () => {
        let count = 0;
        if (state.demoMode) {
          const db = loadDemoDb();
          count = db.photos.filter((p) => p.is_trashed).length;
          db.photos = db.photos.filter((p) => !p.is_trashed);
          saveDemoDb(db);
        } else {
          const res = await apiFetch("/api/trash", { method: "DELETE" });
          count = res.deleted_count;
        }
        showToast(`Permanently deleted ${count} photo(s).`, "success");
        await refreshAll();
      },
    });
  }

  function openCreateFolderPrompt() {
    openPromptModal({
      title: "New Folder",
      label: "Folder name",
      initialValue: "",
      submitLabel: "Create",
      onSubmit: async (name) => {
        if (state.demoMode) {
          const db = loadDemoDb();
          const id = crypto.randomUUID ? crypto.randomUUID() : `f_${Date.now()}`;
          const nowIso = new Date().toISOString();
          db.folders.push({
            id,
            name,
            parent_id: state.currentFolderId || null,
            created_at: nowIso,
            updated_at: nowIso,
          });
          saveDemoDb(db);
        } else {
          await apiFetch("/api/folders", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name,
              parent_id: state.currentFolderId || null,
            }),
          });
        }
        showToast(`Created folder "${name}".`, "success");
        await refreshAll();
      },
    });
  }

  function openRenameFolderPrompt(folder) {
    openPromptModal({
      title: "Rename Folder",
      label: "Folder name",
      initialValue: folder.name,
      submitLabel: "Rename",
      onSubmit: async (name) => {
        if (state.demoMode) {
          const db = loadDemoDb();
          const target = db.folders.find((f) => f.id === folder.id);
          if (target) {
            target.name = name;
            target.updated_at = new Date().toISOString();
            saveDemoDb(db);
          }
        } else {
          await apiFetch(`/api/folders/${folder.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name }),
          });
        }
        showToast(`Folder renamed to "${name}".`, "success");
        await refreshAll();
      },
    });
  }

  function confirmDeleteFolder(folder) {
    openConfirmModal({
      title: "Delete Folder",
      message: `Delete folder "${folder.name}"? Any photos inside will be safely kept in My Photos (Root).`,
      okLabel: "Delete Folder",
      onConfirm: async () => {
        if (state.demoMode) {
          const db = loadDemoDb();
          db.folders = db.folders.filter((f) => f.id !== folder.id && f.parent_id !== folder.id);
          db.photos.forEach((p) => {
            if (p.folder_id === folder.id) p.folder_id = null;
          });
          saveDemoDb(db);
        } else {
          await apiFetch(`/api/folders/${folder.id}`, { method: "DELETE" });
        }
        if (state.currentFolderId === folder.id) {
          state.currentFolderId = folder.parent_id || null;
        }
        showToast(`Deleted folder "${folder.name}".`, "success");
        await refreshAll();
      },
    });
  }

  // -------------------------------------------------------------------------
  // Event Wiring
  // -------------------------------------------------------------------------

  function switchView(view) {
    state.view = view;
    if (view !== "folders") state.currentFolderId = null;
    el.navItems.forEach((btn) => btn.classList.toggle("active", btn.dataset.view === view));
    el.sidebar.classList.remove("open");
    el.sidebarBackdrop.classList.remove("visible");
    loadCurrentViewData();
  }

  function setLayout(layout) {
    state.layout = layout;
    localStorage.setItem("teledrive_layout", layout);
    el.gridViewBtn.classList.toggle("active", layout === "grid");
    el.gridViewBtn.setAttribute("aria-pressed", String(layout === "grid"));
    el.listViewBtn.classList.toggle("active", layout === "list");
    el.listViewBtn.setAttribute("aria-pressed", String(layout === "list"));
    render();
  }

  function initEvents() {
    el.brandHomeLink.addEventListener("click", (e) => {
      e.preventDefault();
      switchView("my-photos");
    });

    el.navItems.forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    el.mobileMenuBtn.addEventListener("click", () => {
      el.sidebar.classList.add("open");
      el.sidebarBackdrop.classList.add("visible");
    });

    el.sidebarBackdrop.addEventListener("click", () => {
      el.sidebar.classList.remove("open");
      el.sidebarBackdrop.classList.remove("visible");
    });

    el.uploadCtaBtn.addEventListener("click", () => openUploadModal());

    el.resetDemoBtn.addEventListener("click", () => {
      const seed = createSeedDemoData();
      saveDemoDb(seed);
      showToast("Demo sample photos restored.", "info");
      refreshAll();
    });

    el.searchInput.addEventListener("input", () => {
      state.search = el.searchInput.value;
      el.clearSearchBtn.classList.toggle("hidden", !state.search);
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => loadCurrentViewData(), 150);
    });

    el.clearSearchBtn.addEventListener("click", () => {
      el.searchInput.value = "";
      state.search = "";
      el.clearSearchBtn.classList.add("hidden");
      loadCurrentViewData();
      el.searchInput.focus();
    });

    el.sortSelect.addEventListener("change", () => {
      state.sort = el.sortSelect.value;
      loadCurrentViewData();
    });

    el.gridViewBtn.addEventListener("click", () => setLayout("grid"));
    el.listViewBtn.addEventListener("click", () => setLayout("list"));

    el.browseFilesBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      el.fileInput.click();
    });

    el.dropZone.addEventListener("click", () => el.fileInput.click());
    el.dropZone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        el.fileInput.click();
      }
    });

    el.fileInput.addEventListener("change", () => {
      if (el.fileInput.files?.length) {
        queueUploadFiles(el.fileInput.files);
        el.fileInput.value = "";
      }
    });

    el.dropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      el.dropZone.classList.add("drag-over");
    });
    el.dropZone.addEventListener("dragleave", () => el.dropZone.classList.remove("drag-over"));
    el.dropZone.addEventListener("drop", (e) => {
      e.preventDefault();
      el.dropZone.classList.remove("drag-over");
      if (e.dataTransfer?.files?.length) queueUploadFiles(e.dataTransfer.files);
    });

    el.startUploadBtn.addEventListener("click", runUploadQueue);

    window.addEventListener("dragenter", (e) => {
      if (e.dataTransfer?.types?.includes("Files")) {
        globalDragCounter += 1;
        if (el.uploadModal.classList.contains("hidden")) {
          el.globalDropOverlay.classList.remove("hidden");
        }
      }
    });
    window.addEventListener("dragleave", () => {
      globalDragCounter = Math.max(0, globalDragCounter - 1);
      if (globalDragCounter === 0) el.globalDropOverlay.classList.add("hidden");
    });
    window.addEventListener("dragover", (e) => {
      if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
    });
    window.addEventListener("drop", (e) => {
      if (e.dataTransfer?.files?.length) {
        e.preventDefault();
        globalDragCounter = 0;
        el.globalDropOverlay.classList.add("hidden");
        if (el.uploadModal.classList.contains("hidden")) openUploadModal(e.dataTransfer.files);
      }
    });

    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const modalId = btn.getAttribute("data-close-modal");
        document.getElementById(modalId)?.classList.add("hidden");
      });
    });

    el.promptForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const val = el.promptInput.value.trim();
      if (!val || !promptCallback) return;
      el.promptSubmitBtn.disabled = true;
      try {
        await promptCallback(val);
        el.promptModal.classList.add("hidden");
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        el.promptSubmitBtn.disabled = false;
      }
    });

    el.moveForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!movePhotoId) return;
      const target = el.moveFolderSelect.value;
      try {
        if (state.demoMode) {
          const db = loadDemoDb();
          const item = db.photos.find((p) => p.id === movePhotoId);
          if (item) {
            item.folder_id = target || null;
            item.updated_at = new Date().toISOString();
            saveDemoDb(db);
          }
        } else {
          const body = target ? { folder_id: target } : { move_to_root: true };
          await apiFetch(`/api/photos/${movePhotoId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
        }
        el.moveModal.classList.add("hidden");
        showToast("Photo moved successfully.", "success");
        await refreshAll();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    el.confirmOkBtn.addEventListener("click", async () => {
      if (!confirmCallback) return;
      el.confirmOkBtn.disabled = true;
      try {
        await confirmCallback();
        el.confirmModal.classList.add("hidden");
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        el.confirmOkBtn.disabled = false;
      }
    });

    el.lightboxCloseBtn.addEventListener("click", closeLightbox);
    el.lightboxPrevBtn.addEventListener("click", () => {
      if (state.lightboxIndex > 0) openLightbox(state.lightboxIndex - 1);
    });
    el.lightboxNextBtn.addEventListener("click", () => {
      if (state.lightboxIndex < state.photos.length - 1) openLightbox(state.lightboxIndex + 1);
    });
    el.lightboxRenameBtn.addEventListener("click", () => {
      const photo = state.photos[state.lightboxIndex];
      if (photo) openRenamePhotoPrompt(photo);
    });
    el.lightboxDeleteBtn.addEventListener("click", () => {
      const photo = state.photos[state.lightboxIndex];
      if (photo) confirmDeletePhoto(photo);
    });

    document.addEventListener("click", (e) => {
      if (!el.contextMenu.classList.contains("hidden") && !el.contextMenu.contains(e.target)) {
        closeContextMenu();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "/" && document.activeElement !== el.searchInput && el.promptModal.classList.contains("hidden")) {
        const tag = document.activeElement?.tagName;
        if (tag !== "INPUT" && tag !== "TEXTAREA") {
          e.preventDefault();
          el.searchInput.focus();
        }
      }

      if (e.key === "Escape") {
        closeContextMenu();
        if (!el.lightboxModal.classList.contains("hidden")) closeLightbox();
        [el.uploadModal, el.promptModal, el.moveModal, el.confirmModal].forEach((m) =>
          m.classList.add("hidden")
        );
      }

      if (!el.lightboxModal.classList.contains("hidden")) {
        if (e.key === "ArrowLeft" && state.lightboxIndex > 0) openLightbox(state.lightboxIndex - 1);
        else if (e.key === "ArrowRight" && state.lightboxIndex < state.photos.length - 1) openLightbox(state.lightboxIndex + 1);
      }
    });
  }

  setLayout(state.layout);
  initEvents();
  detectBackendAndBootstrap();
})();
