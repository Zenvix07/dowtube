/* ============================================================
   Dowtube — Main Application Controller
   ============================================================ */

(() => {
  'use strict';

  const STORAGE_KEYS = {
    HISTORY: 'dowtube_history_v1',
    THEME: 'dowtube_theme_v1',
    BACKEND_URL: 'dowtube_backend_url_v1',
    CHAT: 'dowtube_chat_v1'
  };

  const DEFAULT_BACKEND_URL = 'http://127.0.0.1:8000';

  function resolveInitialBackendUrl() {
    const saved = localStorage.getItem(STORAGE_KEYS.BACKEND_URL);
    if (saved === '__offline__') return '';
    if (saved && saved.trim()) return saved.trim().replace(/\/+$/, '');
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      return window.location.origin;
    }
    return DEFAULT_BACKEND_URL;
  }

  const state = {
    activeTab: 'downloader',
    dlKind: 'video',
    selectedQuality: null,
    analyzedItem: null,
    backendUrl: resolveInitialBackendUrl(),
    backendConnected: false,
    images: [], // { id, file, url }
    audioFile: null,
    audioUrl: null,
    audioDuration: 0,
    pdfFile: null,
    history: [],
    historyFilter: 'all',
    historySearch: '',
    adminUserSearch: '',
    authTab: 'login',
    currentUser: null,
    selectedHistoryIds: new Set(),
    sessionBlobs: new Map(), // historyId -> objectURL (current session re-download)
    pendingConfirm: null
  };

  const VIDEO_QUALITIES = [
    { id: '1080p', label: '1080p Full HD', meta: 'MP4 • H.264 • ~42 MB/min' },
    { id: '720p',  label: '720p HD',      meta: 'MP4 • Balanced • ~24 MB/min' },
    { id: '480p',  label: '480p SD',      meta: 'MP4 • Fast • ~12 MB/min' },
    { id: '360p',  label: '360p Saver',   meta: 'MP4 • Mobile • ~7 MB/min' }
  ];

  const AUDIO_QUALITIES = [
    { id: '320kbps', label: 'MP3 320 kbps', meta: 'High Quality Stereo' },
    { id: '192kbps', label: 'MP3 192 kbps', meta: 'Standard Music' },
    { id: '128kbps', label: 'M4A 128 kbps', meta: 'Compact Mobile' },
    { id: 'wav',     label: 'WAV Lossless', meta: 'Uncompressed PCM' }
  ];

  /* ------------------------------------------------------------
     Helpers & Formatters
     ------------------------------------------------------------ */
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function formatFullDateTime(date = new Date()) {
    const datePart = date.toLocaleDateString(undefined, {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
    const timePart = date.toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    });
    return { datePart, timePart, full: `${datePart} • ${timePart}`, year: date.getFullYear() };
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '—';
    const units = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    let val = bytes;
    while (val >= 1024 && i < units.length - 1) {
      val /= 1024;
      i++;
    }
    return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }

  function formatDuration(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function safeFilename(name, fallback = 'dowtube-file') {
    const clean = String(name || '').trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/\s+/g, '-');
    return clean || fallback;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return url;
  }

  function showToast(message, type = '') {
    const container = $('#toastContainer');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }

  /* ------------------------------------------------------------
     Modal Controls
     ------------------------------------------------------------ */
  function openModal(id) {
    const el = $(`#${id}`);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(id) {
    const el = $(`#${id}`);
    if (el) el.classList.add('hidden');
  }

  function confirmAction(title, message, okLabel, onConfirm) {
    $('#confirmModalTitle').textContent = title;
    $('#confirmModalMessage').textContent = message;
    $('#confirmModalOkBtn').textContent = okLabel || 'Confirm';
    state.pendingConfirm = onConfirm;
    openModal('confirmModal');
  }

  /* ------------------------------------------------------------
     Live Date, Time & Year Clock
     ------------------------------------------------------------ */
  function updateClock() {
    const now = new Date();
    const { full, timePart, year } = formatFullDateTime(now);
    const shortDate = now.toLocaleDateString(undefined, {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
    $('#clockDate').textContent = shortDate;
    $('#clockTime').textContent = timePart;
    $('#mobileClockText').textContent = full;
    $('#footerDateYear').textContent = `© ${year} Dowtube • Desktop & Android Ready`;
  }

  /* ------------------------------------------------------------
     Theme (Light / Dark)
     ------------------------------------------------------------ */
  function initTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.THEME);
    const theme = saved || 'light';
    document.documentElement.setAttribute('data-theme', theme);
  }

  function toggleTheme() {
    const cur = document.documentElement.getAttribute('data-theme') || 'light';
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(STORAGE_KEYS.THEME, next);
  }

  /* ------------------------------------------------------------
     Navigation Tabs
     ------------------------------------------------------------ */
  function switchTab(tabId) {
    const valid = ['downloader', 'image-pdf', 'audio', 'pdf-word', 'history', 'admin'];
    if (!valid.includes(tabId)) return;
    if (tabId === 'admin') {
      renderAdminPanel();
    }
    state.activeTab = tabId;

    $$('.panel').forEach(p => p.classList.toggle('is-active', p.id === `panel-${tabId}`));
    $$('.nav-tab').forEach(b => b.classList.toggle('is-active', b.dataset.tab === tabId));
    $$('.m-nav-item').forEach(b => b.classList.toggle('is-active', b.dataset.tab === tabId));

    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  /* ------------------------------------------------------------
     Platform Detection
     ------------------------------------------------------------ */
  function detectPlatform(urlStr) {
    const raw = String(urlStr || '').trim();
    if (!raw) return { key: 'generic', label: 'URL', short: 'URL', name: 'Web Link' };

    const lower = raw.toLowerCase();
    if (/(youtube\.com|youtu\.be|music\.youtube\.com)/.test(lower)) {
      const isShort = lower.includes('/shorts/');
      return { key: 'youtube', label: 'YT', short: 'YT', name: isShort ? 'YouTube Shorts' : 'YouTube' };
    }
    if (/instagram\.com/.test(lower)) {
      const isReel = lower.includes('/reel');
      return { key: 'instagram', label: 'IG', short: 'IG', name: isReel ? 'Instagram Reels' : 'Instagram' };
    }
    if (/(whatsapp\.com|wa\.me)/.test(lower)) {
      return { key: 'whatsapp', label: 'WA', short: 'WA', name: 'WhatsApp Status' };
    }
    if (/(twitter\.com|x\.com|t\.co)/.test(lower)) {
      return { key: 'twitter', label: 'X', short: 'X', name: 'Twitter / X' };
    }
    if (/(facebook\.com|fb\.watch|fb\.com)/.test(lower)) {
      return { key: 'facebook', label: 'FB', short: 'FB', name: 'Facebook' };
    }
    if (/tiktok\.com/.test(lower)) {
      return { key: 'tiktok', label: 'TT', short: 'TT', name: 'TikTok' };
    }
    if (/vimeo\.com/.test(lower)) {
      return { key: 'vimeo', label: 'VM', short: 'VM', name: 'Vimeo' };
    }
    if (/\.(mp4|webm|mov|m4v|mp3|wav|ogg|m4a|flac)(\?|#|$)/i.test(lower)) {
      return { key: 'direct', label: 'FILE', short: 'MP4', name: 'Direct Media URL' };
    }
    return { key: 'generic', label: 'URL', short: 'WEB', name: 'Media Link' };
  }

  function updateDetectedChip() {
    const val = $('#mediaUrlInput').value;
    const plat = detectPlatform(val);
    const chip = $('#detectedChip');
    chip.dataset.platform = plat.key;
    $('#detectedPlatformText').textContent = plat.label;
    $('#clearUrlBtn').classList.toggle('hidden', !val.length);
  }

  /* ------------------------------------------------------------
     Optional Local Backend Connection
     ------------------------------------------------------------ */
  function updateConnectionUI() {
    const pill = $('#connectionPill');
    const label = $('#connectionLabel');
    const mobileStatus = $('#mobileModeStatus');
    window.DowtubeAuth.setBackend(state.backendConnected ? state.backendUrl : '');
    pill.classList.toggle('is-connected', state.backendConnected);
    label.textContent = state.backendConnected ? 'Server Connected' : 'Browser Mode';
    mobileStatus.textContent = state.backendConnected ? 'Server Ready' : 'Local Mode';

    const footnote = $('#authFootnote');
    if (footnote) {
      footnote.textContent = state.backendConnected
        ? 'Connected to SQLite Server Auth (PBKDF2-SHA256 + signed expiring tokens).'
        : 'Passwords are stored locally using salted SHA-256 hashing. Connect backend/server.py in Settings for SQLite server auth.';
    }
    const noticeTitle = $('#adminAuthNoticeTitle');
    const noticeText = $('#adminAuthNoticeText');
    if (noticeTitle && noticeText) {
      if (state.backendConnected) {
        noticeTitle.textContent = 'SQLite Server Auth Active:';
        noticeText.textContent = `Accounts, roles, and history are verified and stored in SQLite via ${state.backendUrl} using PBKDF2-SHA256 and signed HS256 tokens.`;
      } else {
        noticeTitle.textContent = 'Local Auth Notice:';
        noticeText.textContent = 'Accounts and roles are stored locally in this browser with salted SHA-256 password hashes. Connect backend/server.py in Settings to switch to SQLite + signed-token server auth.';
      }
    }
  }

  async function testBackendUrl(url) {
    const clean = String(url || '').trim().replace(/\/+$/, '');
    if (!clean) return false;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(`${clean}/api/health`, { signal: controller.signal });
      clearTimeout(timer);
      return res.ok;
    } catch (_) {
      return false;
    }
  }

  async function initBackendCheck() {
    if (!state.backendUrl) {
      updateConnectionUI();
      return;
    }
    state.backendConnected = await testBackendUrl(state.backendUrl);
    updateConnectionUI();
    if (state.backendConnected) {
      await window.DowtubeAuth.refreshCurrentUser();
      await syncHistoryFromServer();
      updateAuthUI();
    }
  }

  async function syncHistoryFromServer() {
    if (!state.backendConnected || !window.DowtubeAuth.isBackendMode()) return;
    if (!window.DowtubeAuth.getCurrentUser()) return;
    try {
      const serverItems = await window.DowtubeAuth.fetchServerHistory();
      if (Array.isArray(serverItems)) {
        state.history = serverItems;
        renderHistory();
      }
    } catch (_) {
      // keep local history if server sync fails
    }
  }

  /* ------------------------------------------------------------
     Downloader Flow
     ------------------------------------------------------------ */
  function renderQualityOptions() {
    const list = state.dlKind === 'audio' ? AUDIO_QUALITIES : VIDEO_QUALITIES;
    if (!list.some(q => q.id === state.selectedQuality)) {
      state.selectedQuality = list[0].id;
    }
    const grid = $('#qualityGrid');
    grid.innerHTML = list.map(q => `
      <button type="button" class="quality-option ${q.id === state.selectedQuality ? 'is-selected' : ''}" data-qid="${q.id}">
        <span class="q-label">${escapeHtml(q.label)}</span>
        <span class="q-meta">${escapeHtml(q.meta)}</span>
      </button>
    `).join('');

    const chosen = list.find(q => q.id === state.selectedQuality);
    $('#selectedFormatHint').textContent = chosen
      ? `Selected: ${chosen.label} (${state.dlKind.toUpperCase()})`
      : 'Select a quality option to continue.';
  }

  async function handleAnalyzeUrl(e) {
    e.preventDefault();
    const rawUrl = $('#mediaUrlInput').value.trim();
    if (!rawUrl) return;

    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch (_) {
      showToast('Please enter a valid URL starting with https:// or http://', 'error');
      return;
    }

    const plat = detectPlatform(rawUrl);
    const btn = $('#analyzeUrlBtn');
    btn.disabled = true;
    btn.textContent = 'Analyzing...';

    let title = `${plat.name} Media (${parsed.hostname})`;
    let durationText = plat.key === 'direct' ? 'FILE' : 'MEDIA';
    let modeBadge = plat.key === 'direct' ? 'Direct Browser Download' : 'Requires Local Server';
    let noteText = plat.key === 'direct'
      ? 'This link points directly to a media file. Clicking download will attempt to save it directly.'
      : 'Connect the optional local backend (backend/server.py) in Settings to extract and download real streams from this platform.';

    if (state.backendConnected && state.backendUrl && plat.key !== 'direct') {
      try {
        const res = await fetch(`${state.backendUrl.replace(/\/+$/, '')}/api/info?url=${encodeURIComponent(rawUrl)}`);
        if (res.ok) {
          const info = await res.json();
          if (info.title) title = info.title;
          if (info.duration) durationText = formatDuration(info.duration);
          modeBadge = 'Ready via Local Server';
          noteText = `Fetched live info via ${state.backendUrl}. Select your preferred quality and click Download.`;
        }
      } catch (_) {
        state.backendConnected = false;
        updateConnectionUI();
      }
    }

    state.analyzedItem = { url: rawUrl, platform: plat, title, durationText };

    $('#mediaThumb').dataset.platform = plat.key;
    $('#thumbPlatform').textContent = plat.short;
    $('#thumbDuration').textContent = durationText;
    $('#resultPlatformBadge').textContent = plat.name;
    $('#resultModeBadge').textContent = modeBadge;
    $('#resultModeBadge').className = `badge ${
      plat.key === 'direct' || state.backendConnected ? 'badge-success' : 'badge-neutral'
    }`;
    $('#resultTitle').textContent = title;
    $('#resultUrl').textContent = rawUrl;
    $('#resultNote').textContent = noteText;

    state.dlKind = /\.(mp3|wav|ogg|m4a|flac)(\?|#|$)/i.test(rawUrl) ? 'audio' : 'video';
    $$('.seg-btn').forEach(b => b.classList.toggle('is-active', b.dataset.dlKind === state.dlKind));
    renderQualityOptions();

    $('#analysisCard').classList.remove('hidden');
    btn.disabled = false;
    btn.textContent = 'Analyze Link';
  }

  async function handleStartDownload() {
    if (!state.analyzedItem) return;
    const { url, platform, title } = state.analyzedItem;
    const format = state.selectedQuality || (state.dlKind === 'audio' ? '320kbps' : '720p');

    // Case 1: Local backend connected for social platforms
    if (state.backendConnected && state.backendUrl && platform.key !== 'direct') {
      const apiBase = state.backendUrl.replace(/\/+$/, '');
      const dlUrl = `${apiBase}/api/download?url=${encodeURIComponent(url)}&kind=${encodeURIComponent(state.dlKind)}&quality=${encodeURIComponent(format)}`;
      const a = document.createElement('a');
      a.href = dlUrl;
      a.target = '_blank';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();

      addHistoryItem({
        title,
        category: state.dlKind,
        source: platform.name,
        format: format.toUpperCase(),
        sizeText: 'Server stream',
        url
      });
      showToast('Download started via local Dowtube server!', 'success');
      return;
    }

    // Case 2: Direct media file link
    if (platform.key === 'direct') {
      const fileName = safeFilename(url.split('/').pop().split('?')[0], `dowtube-${state.dlKind}`);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();

      addHistoryItem({
        title: fileName,
        category: state.dlKind,
        source: 'Direct URL',
        format: format.toUpperCase(),
        sizeText: 'Direct link',
        url
      });
      showToast('Direct download triggered and logged in History.', 'success');
      return;
    }

    // Case 3: Browser-only mode for third-party platform URLs
    addHistoryItem({
      title: `${title}`,
      category: state.dlKind,
      source: platform.name,
      format: `${format.toUpperCase()} (Saved Link)`,
      sizeText: 'Needs server',
      url
    });
    showToast('Saved link to History. Connect backend/server.py in Settings for live download.', 'info');
    openModal('settingsModal');
  }

  /* ------------------------------------------------------------
     Image -> PDF Tool
     ------------------------------------------------------------ */
  function addImageFiles(fileList) {
    const valid = Array.from(fileList).filter(f => f.type.startsWith('image/'));
    if (!valid.length) {
      showToast('Please select valid image files (JPG, PNG, WebP, GIF).', 'error');
      return;
    }
    valid.forEach(file => {
      state.images.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        url: URL.createObjectURL(file)
      });
    });
    renderImageGrid();
  }

  function renderImageGrid() {
    const wrap = $('#imgListWrap');
    const grid = $('#imagePreviewGrid');
    const btn = $('#convertImgPdfBtn');
    const has = state.images.length > 0;

    wrap.classList.toggle('hidden', !has);
    btn.disabled = !has;
    $('#imgCountText').textContent = `${state.images.length} image${state.images.length === 1 ? '' : 's'} selected`;
    $('#imgPdfStatus').textContent = has
      ? `Ready to combine ${state.images.length} page${state.images.length === 1 ? '' : 's'} into PDF.`
      : 'Add at least one image to generate a PDF.';

    grid.innerHTML = state.images.map((item, idx) => `
      <div class="img-item">
        <img src="${item.url}" alt="Page ${idx + 1}: ${escapeHtml(item.file.name)}" loading="lazy">
        <div class="img-item-meta">
          <span class="img-item-name" title="${escapeHtml(item.file.name)}">${idx + 1}. ${escapeHtml(item.file.name)}</span>
          <div class="img-item-actions">
            <div>
              <button type="button" class="mini-btn" data-img-act="up" data-idx="${idx}" ${idx === 0 ? 'disabled' : ''} title="Move earlier">←</button>
              <button type="button" class="mini-btn" data-img-act="down" data-idx="${idx}" ${idx === state.images.length - 1 ? 'disabled' : ''} title="Move later">→</button>
            </div>
            <button type="button" class="mini-btn del" data-img-act="del" data-idx="${idx}" title="Remove image">✕</button>
          </div>
        </div>
      </div>
    `).join('');
  }

  function clearImages() {
    state.images.forEach(item => URL.revokeObjectURL(item.url));
    state.images = [];
    renderImageGrid();
  }

  async function handleConvertImgPdf() {
    if (!state.images.length) return;
    const btn = $('#convertImgPdfBtn');
    btn.disabled = true;
    btn.textContent = 'Generating PDF...';
    $('#imgPdfStatus').textContent = 'Encoding images into PDF pages...';

    try {
      const files = state.images.map(x => x.file);
      const pageSize = $('#pdfPageSize').value;
      const orientation = $('#pdfOrientation').value;
      const margin = Number($('#pdfMargin').value);
      const quality = Number($('#pdfQuality').value) || 0.88;
      const maxDim = quality <= 0.7 ? 1400 : 2200;
      const blob = await window.DowtubeConverters.imagesToPdf(files, { pageSize, orientation, margin, quality, maxDim });

      const outName = `${safeFilename($('#pdfFileName').value, 'dowtube-images')}.pdf`;
      const dlUrl = triggerDownload(blob, outName);

      const entryId = addHistoryItem({
        title: outName,
        category: 'image-pdf',
        source: `${files.length} image${files.length === 1 ? '' : 's'}`,
        format: `PDF (${pageSize.toUpperCase()})`,
        sizeText: formatBytes(blob.size)
      });
      state.sessionBlobs.set(entryId, { url: dlUrl, filename: outName });

      $('#imgPdfStatus').textContent = `Created ${outName} (${formatBytes(blob.size)}).`;
      showToast(`PDF ready: ${outName}`, 'success');
    } catch (err) {
      $('#imgPdfStatus').textContent = `Conversion failed: ${err.message}`;
      showToast(err.message || 'Failed to create PDF.', 'error');
    } finally {
      btn.disabled = state.images.length === 0;
      btn.textContent = 'Convert & Download PDF';
    }
  }

  /* ------------------------------------------------------------
     Audio Converter & Video-to-Audio Tool
     ------------------------------------------------------------ */
  function setAudioFile(file) {
    if (!file) return;
    if (state.audioUrl) URL.revokeObjectURL(state.audioUrl);
    state.audioFile = file;
    state.audioUrl = URL.createObjectURL(file);

    const baseName = file.name.replace(/\.[^.]+$/, '');
    $('#audioFileName').textContent = file.name;
    $('#audioFileMeta').textContent = `${file.type || 'Media file'} • ${formatBytes(file.size)}`;
    $('#audioOutName').value = `${baseName}-converted`;
    const player = $('#audioPreviewPlayer');
    player.src = state.audioUrl;

    $('#audioWorkspace').classList.remove('hidden');
    $('#convertAudioBtn').disabled = false;
    $('#audioStatus').textContent = 'Ready to convert to lossless 16-bit PCM WAV.';
  }

  function clearAudioFile() {
    if (state.audioUrl) URL.revokeObjectURL(state.audioUrl);
    state.audioFile = null;
    state.audioUrl = null;
    state.audioDuration = 0;
    $('#audioPreviewPlayer').src = '';
    $('#audioFileInput').value = '';
    $('#audioWorkspace').classList.add('hidden');
    $('#convertAudioBtn').disabled = true;
    $('#audioStatus').textContent = 'Upload an audio or video file to begin.';
  }

  async function handleConvertAudio() {
    if (!state.audioFile) return;
    const btn = $('#convertAudioBtn');
    btn.disabled = true;
    btn.textContent = 'Converting...';
    $('#audioStatus').textContent = 'Decoding and rendering audio track...';

    try {
      const sampleRate = Number($('#audioSampleRate').value);
      const channels = Number($('#audioChannels').value);
      const trimStart = Number($('#audioTrimStart').value) || 0;
      const trimEnd = Number($('#audioTrimEnd').value) || 0;
      const gain = (Number($('#audioGain').value) || 100) / 100;

      const result = await window.DowtubeConverters.convertAudioToWav(state.audioFile, {
        sampleRate,
        channels,
        trimStart,
        trimEnd,
        gain
      });

      const outName = `${safeFilename($('#audioOutName').value, 'dowtube-audio')}.wav`;
      const dlUrl = triggerDownload(result.blob, outName);

      const entryId = addHistoryItem({
        title: outName,
        category: 'audio',
        source: state.audioFile.type.startsWith('video/') ? 'Video → Audio' : 'Audio File',
        format: `WAV ${(sampleRate / 1000).toFixed(1)}kHz ${channels === 1 ? 'Mono' : 'Stereo'}`,
        sizeText: formatBytes(result.blob.size)
      });
      state.sessionBlobs.set(entryId, { url: dlUrl, filename: outName });

      $('#audioStatus').textContent = `Downloaded ${outName} (${formatBytes(result.blob.size)} • ${formatDuration(result.duration)}).`;
      showToast(`Audio converted: ${outName}`, 'success');
    } catch (err) {
      $('#audioStatus').textContent = `Could not decode file: ${err.message}`;
      showToast('This browser could not decode that media format.', 'error');
    } finally {
      btn.disabled = !state.audioFile;
      btn.textContent = 'Convert & Download Audio';
    }
  }

  /* ------------------------------------------------------------
     PDF -> Word Tool
     ------------------------------------------------------------ */
  async function setPdfFile(file) {
    if (!file) return;
    state.pdfFile = file;
    const baseName = file.name.replace(/\.pdf$/i, '');

    $('#pdfSourceName').textContent = file.name;
    $('#pdfSourceMeta').textContent = `PDF • ${formatBytes(file.size)} • Extracting text...`;
    $('#wordOutName').value = `${baseName}-word`;
    $('#extractedTextArea').value = '';
    $('#pdfWorkspace').classList.remove('hidden');
    $('#convertPdfWordBtn').disabled = true;
    $('#pdfWordStatus').textContent = 'Reading PDF streams locally...';

    try {
      const buf = await file.arrayBuffer();
      const res = await window.DowtubeConverters.extractPdfText(buf);
      $('#pdfSourceMeta').textContent = `PDF • ${formatBytes(file.size)} • ~${res.pageCount} page${res.pageCount === 1 ? '' : 's'}`;

      if (res.isScannedLikely) {
        $('#extractedTextArea').value = '';
        $('#pdfExtractNote').textContent =
          'No selectable text stream was detected. This PDF may be scanned images or use custom font encoding. You can paste/type content above and export to Word.';
        $('#pdfWordStatus').textContent = 'Add or review text above before exporting.';
      } else {
        $('#extractedTextArea').value = res.text;
        $('#pdfExtractNote').textContent =
          `Extracted ${res.text.split(/\s+/).filter(Boolean).length} words. You can edit the text above before exporting.`;
        $('#pdfWordStatus').textContent = 'Ready to export as a Word document.';
      }
      $('#convertPdfWordBtn').disabled = false;
    } catch (err) {
      $('#pdfSourceMeta').textContent = `PDF • ${formatBytes(file.size)}`;
      $('#pdfWordStatus').textContent = `Failed to read PDF: ${err.message}`;
      showToast('Could not extract text from that PDF.', 'error');
    }
  }

  function clearPdfFile() {
    state.pdfFile = null;
    $('#pdfFileInput').value = '';
    $('#extractedTextArea').value = '';
    $('#pdfWorkspace').classList.add('hidden');
    $('#convertPdfWordBtn').disabled = true;
    $('#pdfWordStatus').textContent = 'Upload a PDF file to extract and convert to Word.';
  }

  function handleConvertPdfWord() {
    const text = $('#extractedTextArea').value.trim();
    if (!text) {
      showToast('No text to export yet. Upload a text-based PDF or enter text.', 'error');
      return;
    }
    const format = $('#wordExportFormat').value;
    const base = safeFilename($('#wordOutName').value, 'dowtube-document');
    let blob;
    let ext;
    if (format === 'docx') {
      blob = window.DowtubeConverters.createDocxBlob(text, base);
      ext = 'docx';
    } else if (format === 'doc') {
      blob = window.DowtubeConverters.createDocBlob(text, base);
      ext = 'doc';
    } else {
      blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      ext = 'txt';
    }

    const outName = `${base}.${ext}`;
    const dlUrl = triggerDownload(blob, outName);

    const entryId = addHistoryItem({
      title: outName,
      category: 'pdf-word',
      source: state.pdfFile ? state.pdfFile.name : 'PDF Document',
      format: ext.toUpperCase(),
      sizeText: formatBytes(blob.size)
    });
    state.sessionBlobs.set(entryId, { url: dlUrl, filename: outName });

    $('#pdfWordStatus').textContent = `Exported ${outName} (${formatBytes(blob.size)}).`;
    showToast(`Downloaded ${outName}`, 'success');
  }

  /* ------------------------------------------------------------
     Download History & Badge
     ------------------------------------------------------------ */
  function loadHistory() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEYS.HISTORY) || '[]');
      state.history = Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      state.history = [];
    }
  }

  function saveHistory() {
    localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(state.history));
  }

  function addHistoryItem(item) {
    const now = new Date();
    const { full, datePart, timePart, year } = formatFullDateTime(now);
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const owner = state.currentUser ? state.currentUser.email : 'guest';
    const ownerName = state.currentUser ? state.currentUser.name : 'Guest';
    const entry = {
      id,
      title: item.title || 'Dowtube Item',
      category: item.category || 'video',
      source: item.source || 'Dowtube',
      format: item.format || '—',
      sizeText: item.sizeText || '—',
      url: item.url || '',
      ownerEmail: owner,
      ownerName,
      createdAt: now.toISOString(),
      datePart,
      timePart,
      year,
      timestampText: full
    };
    state.history.unshift(entry);
    if (state.history.length > 200) state.history = state.history.slice(0, 200);
    if (state.backendConnected && state.currentUser) {
      window.DowtubeAuth.pushServerHistory(entry).then(saved => {
        if (saved && saved.id) {
          entry.id = saved.id;
          renderHistory();
        }
      }).catch(() => {});
    } else {
      saveHistory();
    }
    renderHistory();
    if (state.activeTab === 'admin') renderAdminPanel();
    return id;
  }

  function getScopedHistory() {
    const user = state.currentUser;
    if (user && user.role === 'admin') return state.history;
    if (user) return state.history.filter(item => (item.ownerEmail || 'guest') === user.email);
    return state.history.filter(item => !item.ownerEmail || item.ownerEmail === 'guest');
  }

  function getFilteredHistory() {
    const term = state.historySearch.trim().toLowerCase();
    return getScopedHistory().filter(item => {
      const matchCat = state.historyFilter === 'all' || item.category === state.historyFilter;
      const matchText = !term ||
        item.title.toLowerCase().includes(term) ||
        item.source.toLowerCase().includes(term) ||
        item.format.toLowerCase().includes(term) ||
        (item.ownerEmail || '').toLowerCase().includes(term) ||
        item.timestampText.toLowerCase().includes(term);
      return matchCat && matchText;
    });
  }

  function updateHistoryBadges() {
    const total = getScopedHistory().length;
    $('#desktopHistoryBadge').textContent = total;
    $('#mobileHistoryBadge').textContent = total;
    $('#historyHeadingCount').textContent = total;
    $('#clearHistoryBtn').disabled = total === 0;
    $('#exportHistoryCsvBtn').disabled = total === 0;
  }

  function renderRecentStrip() {
    const wrap = $('#recentWrap');
    const list = $('#recentHistoryList');
    const scoped = getScopedHistory();
    if (!scoped.length) {
      wrap.classList.add('hidden');
      list.innerHTML = '';
      return;
    }
    const tagMap = { video: 'VID', audio: 'AUD', 'image-pdf': 'PDF', 'pdf-word': 'DOC' };
    wrap.classList.remove('hidden');
    list.innerHTML = scoped.slice(0, 3).map(item => `
      <div class="recent-item">
        <div class="recent-item-main">
          <div class="history-type-badge ${escapeHtml(item.category)}">${tagMap[item.category] || 'FILE'}</div>
          <div style="min-width:0">
            <p class="recent-item-title" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</p>
            <span class="recent-item-meta">${escapeHtml(item.source)} • ${escapeHtml(item.format)} • ${escapeHtml(item.timestampText)}</span>
          </div>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" data-goto="history">Open</button>
      </div>
    `).join('');
  }

  function exportHistoryCsv(exportAll = false) {
    const list = exportAll ? state.history : getScopedHistory();
    if (!list.length) return;
    const esc = (v) => `"${String(v || '').replace(/"/g, '""')}"`;
    const rows = [
      ['Title', 'Owner', 'Category', 'Source', 'Format', 'Size', 'Date & Time', 'URL'].join(',')
    ];
    list.forEach(item => {
      rows.push([
        esc(item.title),
        esc(item.ownerEmail || 'guest'),
        esc(item.category),
        esc(item.source),
        esc(item.format),
        esc(item.sizeText),
        esc(item.timestampText),
        esc(item.url)
      ].join(','));
    });
    const blob = new Blob(['\ufeff', rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const name = `dowtube-history-${new Date().toISOString().slice(0, 10)}.csv`;
    const url = triggerDownload(blob, name);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast(`Exported ${list.length} history rows to CSV.`, 'success');
  }

  function renderHistory() {
    updateHistoryBadges();
    renderRecentStrip();
    const scoped = getScopedHistory();
    const visible = getFilteredHistory();
    const listEl = $('#historyList');
    const emptyEl = $('#historyEmpty');
    const selectBar = $('#historySelectBar');

    // Prune deleted or out-of-scope selections
    const validIds = new Set(scoped.map(h => h.id));
    for (const id of Array.from(state.selectedHistoryIds)) {
      if (!validIds.has(id)) state.selectedHistoryIds.delete(id);
    }

    const selCount = state.selectedHistoryIds.size;
    $('#selectedCount').textContent = selCount;
    $('#deleteSelectedBtn').disabled = selCount === 0;

    if (!visible.length) {
      listEl.innerHTML = '';
      selectBar.classList.add('hidden');
      emptyEl.classList.remove('hidden');
      const isFiltered = scoped.length > 0 && (state.historyFilter !== 'all' || state.historySearch.trim() !== '');
      $('#historyEmptyTitle').textContent = isFiltered ? 'No matching history items' : 'No download history yet';
      $('#historyEmptyText').textContent = isFiltered
        ? 'Try clearing your search or switching the category filter.'
        : 'Downloaded media and converted files will be listed here with their exact date, time, and year.';
      const actionBtn = $('#historyEmptyActionBtn');
      if (isFiltered) {
        actionBtn.textContent = 'Clear Filters';
        actionBtn.removeAttribute('data-goto');
        actionBtn.dataset.clearFilters = '1';
      } else {
        actionBtn.textContent = 'Go to Downloader';
        actionBtn.removeAttribute('data-clear-filters');
        actionBtn.dataset.goto = 'downloader';
      }
      return;
    }

    emptyEl.classList.add('hidden');
    selectBar.classList.remove('hidden');
    $('#visibleCountText').textContent = `${visible.length} shown`;

    const allVisibleSelected = visible.every(v => state.selectedHistoryIds.has(v.id));
    $('#selectAllCheckbox').checked = allVisibleSelected;

    const tagMap = {
      video: 'VID',
      audio: 'AUD',
      'image-pdf': 'PDF',
      'pdf-word': 'DOC'
    };

    const isAdminView = Boolean(state.currentUser && state.currentUser.role === 'admin');

    listEl.innerHTML = visible.map(item => {
      const checked = state.selectedHistoryIds.has(item.id);
      const canRedownload = state.sessionBlobs.has(item.id);
      const safeHref = item.url && /^https?:\/\//i.test(item.url) ? escapeHtml(item.url) : '';
      return `
        <div class="history-row ${checked ? 'is-selected' : ''}" data-hid="${item.id}">
          <input type="checkbox" class="history-check" data-check-id="${item.id}" ${checked ? 'checked' : ''} aria-label="Select ${escapeHtml(item.title)}">
          <div class="history-type-badge ${escapeHtml(item.category)}">${tagMap[item.category] || 'FILE'}</div>
          <div class="history-info">
            <h3 class="history-title" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</h3>
            <div class="history-meta">
              <span>${escapeHtml(item.source)}</span>
              <span>${escapeHtml(item.format)}</span>
              <span>${escapeHtml(item.sizeText)}</span>
              ${isAdminView ? `<span>Owner: ${escapeHtml(item.ownerEmail || 'guest')}</span>` : ''}
              <span>${escapeHtml(item.timestampText)}</span>
            </div>
          </div>
          <div class="history-actions">
            ${canRedownload ? `<button type="button" class="btn btn-secondary btn-sm" data-redownload="${item.id}">Save Again</button>` : ''}
            ${!canRedownload && safeHref ? `<a class="btn btn-secondary btn-sm" href="${safeHref}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Open Link</a>` : ''}
            <button type="button" class="btn btn-ghost btn-sm text-danger" data-delete-id="${item.id}">Delete</button>
          </div>
        </div>
      `;
    }).join('');
  }

  function deleteHistoryIds(ids) {
    const idSet = new Set(ids);
    state.history = state.history.filter(h => !idSet.has(h.id));
    ids.forEach(id => {
      state.selectedHistoryIds.delete(id);
      const blobInfo = state.sessionBlobs.get(id);
      if (blobInfo) {
        URL.revokeObjectURL(blobInfo.url);
        state.sessionBlobs.delete(id);
      }
    });
    if (state.backendConnected && state.currentUser) {
      window.DowtubeAuth.bulkDeleteServerHistory(ids).catch(() => {});
    } else {
      saveHistory();
    }
    renderHistory();
  }

  /* ------------------------------------------------------------
     Dowtube Chat Box
     ------------------------------------------------------------ */
  let chatHistory = [];

  function loadChat() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.CHAT) || '[]');
      chatHistory = Array.isArray(saved) ? saved : [];
    } catch (_) {
      chatHistory = [];
    }
    if (!chatHistory.length) {
      const { full } = formatFullDateTime();
      chatHistory.push({
        role: 'bot',
        text: 'Welcome to Dowtube! Ask me about video/audio downloads (YouTube, Instagram Reels, WhatsApp, Twitter/X), Image → PDF, PDF → Word, Audio conversion, or your Download History.',
        time: full
      });
    }
    renderChat();
  }

  function saveChat() {
    localStorage.setItem(STORAGE_KEYS.CHAT, JSON.stringify(chatHistory.slice(-60)));
  }

  function renderChat() {
    const box = $('#chatMessages');
    box.innerHTML = chatHistory.map(m => {
      const urlAttr = m.action && m.action.url ? ` data-load-url="${escapeHtml(m.action.url)}"` : '';
      const actionBtn = m.action
        ? `<div><button type="button" class="chat-action-link" data-goto="${escapeHtml(m.action.tab)}"${urlAttr}>${escapeHtml(m.action.label)}</button></div>`
        : '';
      return `
        <div class="chat-msg ${m.role}">
          <div>${escapeHtml(m.text)}</div>
          ${actionBtn}
          <span class="chat-time">${escapeHtml(m.time || '')}</span>
        </div>
      `;
    }).join('');
    box.scrollTop = box.scrollHeight;
  }

  function sendChatMessage(text) {
    const clean = String(text || '').trim();
    if (!clean) return;
    const { full } = formatFullDateTime();

    chatHistory.push({ role: 'user', text: clean, time: full });

    const scopedHist = getScopedHistory();
    const reply = window.DowtubeAssistant.getReply(clean, {
      historyCount: scopedHist.length,
      latestHistoryItem: scopedHist[0] || null,
      dateTimeText: full,
      backendConnected: state.backendConnected,
      backendUrl: state.backendUrl,
      currentUser: state.currentUser
    });

    chatHistory.push({
      role: 'bot',
      text: reply.text,
      action: reply.action || null,
      time: formatFullDateTime().full
    });

    saveChat();
    renderChat();
  }

  function setChatOpen(open) {
    $('#chatDrawer').classList.toggle('hidden', !open);
    $('#chatToggleBtn').setAttribute('aria-expanded', String(open));
    if (open) {
      setTimeout(() => $('#chatInput').focus(), 40);
    }
  }

  /* ------------------------------------------------------------
     Authentication (User Login, Sign Up, Admin Login) & Admin Panel
     ------------------------------------------------------------ */
  function getInitials(name) {
    const parts = String(name || 'U').trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return (parts[0][0] || 'U').toUpperCase();
  }

  function showAuthError(msg) {
    const box = $('#authErrorBox');
    if (!msg) {
      box.textContent = '';
      box.classList.add('hidden');
      return;
    }
    box.textContent = msg;
    box.classList.remove('hidden');
  }

  async function setAuthTab(tab) {
    state.authTab = tab;
    showAuthError('');
    $$('.auth-tab').forEach(b => b.classList.toggle('is-active', b.dataset.authTab === tab));
    $('#userLoginForm').classList.toggle('hidden', tab !== 'login');
    $('#signUpForm').classList.toggle('hidden', tab !== 'signup');
    $('#adminAuthPane').classList.toggle('hidden', tab !== 'admin');

    if (tab === 'admin') {
      const hasAdmin = await window.DowtubeAuth.hasAdminAccountAsync();
      $('#adminSetupForm').classList.toggle('hidden', hasAdmin);
      $('#adminLoginForm').classList.toggle('hidden', !hasAdmin);
    }
  }

  function openAuthModal(tab = 'login') {
    setAuthTab(tab);
    openModal('authModal');
  }

  function updateAuthUI() {
    state.currentUser = window.DowtubeAuth.getCurrentUser();
    const user = state.currentUser;
    const isAdmin = Boolean(user && user.role === 'admin');

    $('#headerSignInBtn').classList.toggle('hidden', Boolean(user));
    $('#headerAccountChip').classList.toggle('hidden', !user);
    $('#desktopAdminTab').classList.toggle('hidden', !isAdmin);

    if (user) {
      $('#headerAccountChip').classList.toggle('is-admin', isAdmin);
      $('#headerAvatarText').textContent = getInitials(user.name);
      $('#headerAccountName').textContent = user.name;
      $('#headerAccountRole').textContent = isAdmin ? 'Admin' : 'User';
    }

    renderHistory();
    if (state.activeTab === 'admin') {
      renderAdminPanel();
    }
  }

  function openProfileModal() {
    const user = state.currentUser;
    if (!user) {
      openAuthModal('login');
      return;
    }
    const isAdmin = user.role === 'admin';
    const ownedCount = state.history.filter(h => (h.ownerEmail || 'guest') === user.email).length;

    $('#profileAvatarLg').textContent = getInitials(user.name);
    $('#profileAvatarLg').style.background = isAdmin ? '#0f172a' : 'var(--brand)';
    $('#profileName').textContent = user.name;
    $('#profileEmail').textContent = user.email;
    $('#profileRoleBadge').textContent = isAdmin ? 'Administrator' : 'Standard User';
    $('#profileRoleBadge').className = `badge ${isAdmin ? 'badge-info' : 'badge-neutral'}`;
    $('#profileJoined').textContent = window.DowtubeAuth.formatTimestamp(user.createdAt);
    $('#profileLastLogin').textContent = window.DowtubeAuth.formatTimestamp(user.lastLoginAt);
    $('#profileHistoryCount').textContent = `${ownedCount} (${state.history.length} total on device)`;
    $('#profileOpenAdminBtn').classList.toggle('hidden', !isAdmin);
    $('#profileNameInput').value = user.name;
    $('#profilePasswordForm').reset();
    $('#profileErrorBox').classList.add('hidden');
    $('#profileSettingsDetails').open = false;
    openModal('profileModal');
  }

  async function renderAdminPanel() {
    const user = window.DowtubeAuth.getCurrentUser();
    const isAdmin = Boolean(user && user.role === 'admin');

    $('#adminGuardNotice').classList.toggle('hidden', isAdmin);
    $('#adminContentWrap').classList.toggle('hidden', !isAdmin);
    $('#adminCreateUserBtn').classList.toggle('hidden', !isAdmin);
    $('#adminSignOutBtn').classList.toggle('hidden', !isAdmin);
    if (!isAdmin) return;

    let allUsers = [];
    let stats = { total: 0, active: 0, admins: 0 };
    try {
      const res = await window.DowtubeAuth.listUsersWithStatsAsync();
      allUsers = res.users;
      stats = res.stats;
    } catch (err) {
      showToast(err.message || 'Could not load accounts.', 'error');
      return;
    }

    $('#kpiTotalUsers').textContent = stats.total;
    $('#kpiActiveUsers').textContent = stats.active;
    $('#kpiAdmins').textContent = stats.admins;
    $('#kpiTotalDownloads').textContent = state.history.length;

    const term = state.adminUserSearch.trim().toLowerCase();
    const users = allUsers.filter(u =>
      !term ||
      u.name.toLowerCase().includes(term) ||
      u.email.toLowerCase().includes(term) ||
      u.role.toLowerCase().includes(term) ||
      u.status.toLowerCase().includes(term)
    );

    const tbody = $('#adminUsersTbody');
    $('#adminUsersEmpty').classList.toggle('hidden', users.length > 0);
    tbody.innerHTML = users.map(u => {
      const isSelf = u.id === user.id;
      const itemCount = state.history.filter(h => (h.ownerEmail || 'guest') === u.email).length;
      return `
        <tr>
          <td><strong>${escapeHtml(u.name)}</strong>${isSelf ? ' <span class="muted-text">(you)</span>' : ''}</td>
          <td>${escapeHtml(u.email)}</td>
          <td><span class="role-pill ${u.role}">${u.role === 'admin' ? 'Admin' : 'User'}</span></td>
          <td><span class="status-pill ${u.status}">${u.status === 'suspended' ? 'Suspended' : 'Active'}</span></td>
          <td>${escapeHtml(window.DowtubeAuth.formatTimestamp(u.createdAt))}</td>
          <td>${escapeHtml(window.DowtubeAuth.formatTimestamp(u.lastLoginAt))}</td>
          <td>${itemCount}</td>
          <td class="text-right">
            <div class="table-actions">
              <button type="button" class="mini-btn" data-admin-act="role" data-uid="${u.id}" data-cur-role="${u.role}" ${isSelf ? 'disabled' : ''}>${u.role === 'admin' ? 'Demote' : 'Make Admin'}</button>
              <button type="button" class="mini-btn" data-admin-act="status" data-uid="${u.id}" data-cur-status="${u.status}" ${isSelf ? 'disabled' : ''}>${u.status === 'suspended' ? 'Activate' : 'Suspend'}</button>
              <button type="button" class="mini-btn del" data-admin-act="delete" data-uid="${u.id}" ${isSelf ? 'disabled' : ''}>Delete</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    const actBody = $('#adminActivityTbody');
    $('#adminActivityEmpty').classList.toggle('hidden', state.history.length > 0);
    actBody.innerHTML = state.history.slice(0, 50).map(item => `
      <tr>
        <td style="max-width:220px;overflow:hidden;text-overflow:ellipsis;" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</td>
        <td>${escapeHtml(item.ownerEmail || 'guest')}</td>
        <td>${escapeHtml(item.category)}</td>
        <td>${escapeHtml(item.format)}</td>
        <td>${escapeHtml(item.timestampText)}</td>
      </tr>
    `).join('');
  }

  function performSignOut() {
    window.DowtubeAuth.logout();
    if (state.backendConnected) loadHistory();
    updateAuthUI();
    closeModal('profileModal');
    if (state.activeTab === 'admin') switchTab('downloader');
    showToast('Signed out of Dowtube.');
  }

  /* ------------------------------------------------------------
     Dropzone Helper
     ------------------------------------------------------------ */
  function bindDropzone(zoneEl, inputEl, onFiles) {
    zoneEl.addEventListener('click', () => inputEl.click());
    zoneEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        inputEl.click();
      }
    });
    inputEl.addEventListener('change', () => {
      if (inputEl.files && inputEl.files.length) onFiles(inputEl.files);
    });
    ['dragenter', 'dragover'].forEach(evt => {
      zoneEl.addEventListener(evt, (e) => {
        e.preventDefault();
        zoneEl.classList.add('is-dragover');
      });
    });
    ['dragleave', 'drop'].forEach(evt => {
      zoneEl.addEventListener(evt, (e) => {
        e.preventDefault();
        zoneEl.classList.remove('is-dragover');
      });
    });
    zoneEl.addEventListener('drop', (e) => {
      if (e.dataTransfer && e.dataTransfer.files.length) {
        onFiles(e.dataTransfer.files);
      }
    });
  }

  /* ------------------------------------------------------------
     Initialize & Wire Events
     ------------------------------------------------------------ */
  function bindEvents() {
    // Navigation tabs (desktop + mobile + brand link + quick tiles)
    document.addEventListener('click', (e) => {
      const tabBtn = e.target.closest('[data-tab]');
      if (tabBtn) {
        switchTab(tabBtn.dataset.tab);
        return;
      }
      const clearFilterBtn = e.target.closest('[data-clear-filters]');
      if (clearFilterBtn) {
        state.historyFilter = 'all';
        state.historySearch = '';
        $('#historySearch').value = '';
        $$('.filter-pill').forEach(p => p.classList.toggle('is-active', p.dataset.filter === 'all'));
        renderHistory();
        return;
      }
      const gotoBtn = e.target.closest('[data-goto]');
      if (gotoBtn) {
        const loadUrl = gotoBtn.dataset.loadUrl;
        switchTab(gotoBtn.dataset.goto);
        if (loadUrl) {
          $('#mediaUrlInput').value = loadUrl;
          updateDetectedChip();
          $('#urlForm').dispatchEvent(new Event('submit', { cancelable: true }));
        }
        if (gotoBtn.classList.contains('chat-action-link')) setChatOpen(false);
        return;
      }
      const closeBtn = e.target.closest('[data-close-modal]');
      if (closeBtn) {
        closeModal(closeBtn.dataset.closeModal);
        return;
      }
    });

    $('#themeToggle').addEventListener('click', toggleTheme);

    // Settings modal
    const openSettings = () => {
      $('#backendUrlInput').value = state.backendUrl || 'http://127.0.0.1:8000';
      $('#backendTestStatus').textContent = state.backendConnected
        ? `Connected to ${state.backendUrl}`
        : 'Not connected — running in Browser Mode.';
      openModal('settingsModal');
    };
    $('#serverSettingsBtn').addEventListener('click', openSettings);
    $('#connectionPill').addEventListener('click', openSettings);

    $('#testBackendBtn').addEventListener('click', async () => {
      const url = $('#backendUrlInput').value.trim();
      $('#backendTestStatus').textContent = 'Testing connection...';
      const ok = await testBackendUrl(url);
      $('#backendTestStatus').textContent = ok
        ? `Connected successfully to ${url}`
        : 'Could not reach server. Make sure backend/server.py is running.';
    });

    $('#saveBackendBtn').addEventListener('click', async () => {
      const url = $('#backendUrlInput').value.trim().replace(/\/+$/, '');
      state.backendUrl = url;
      localStorage.setItem(STORAGE_KEYS.BACKEND_URL, url);
      state.backendConnected = await testBackendUrl(url);
      updateConnectionUI();
      if (state.backendConnected) {
        await window.DowtubeAuth.refreshCurrentUser();
        await syncHistoryFromServer();
      } else {
        loadHistory();
      }
      updateAuthUI();
      closeModal('settingsModal');
      showToast(state.backendConnected ? 'Local server & SQLite auth connected!' : 'Saved URL (server not reachable yet).', state.backendConnected ? 'success' : 'info');
    });

    $('#disconnectBackendBtn').addEventListener('click', () => {
      state.backendUrl = '';
      state.backendConnected = false;
      localStorage.setItem(STORAGE_KEYS.BACKEND_URL, '__offline__');
      updateConnectionUI();
      loadHistory();
      updateAuthUI();
      closeModal('settingsModal');
      showToast('Switched to Browser Mode.');
    });

    // Confirm modal
    $('#confirmModalOkBtn').addEventListener('click', () => {
      const fn = state.pendingConfirm;
      state.pendingConfirm = null;
      closeModal('confirmModal');
      if (typeof fn === 'function') fn();
    });

    // Close modals on backdrop click or Escape
    $$('.modal-backdrop').forEach(bd => {
      bd.addEventListener('click', (e) => {
        if (e.target === bd) closeModal(bd.id);
      });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeModal('settingsModal');
        closeModal('confirmModal');
        closeModal('authModal');
        closeModal('profileModal');
        closeModal('adminCreateModal');
        if (!$('#chatDrawer').classList.contains('hidden')) setChatOpen(false);
      }
    });

    // Auth header & modal controls
    $('#headerSignInBtn').addEventListener('click', () => openAuthModal('login'));
    $('#headerAccountChip').addEventListener('click', openProfileModal);
    $('#profileSignOutBtn').addEventListener('click', performSignOut);
    $('#adminSignOutBtn').addEventListener('click', performSignOut);
    $('#profileOpenAdminBtn').addEventListener('click', () => {
      closeModal('profileModal');
      switchTab('admin');
    });
    $('#profileNameForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = $('#profileErrorBox');
      errBox.classList.add('hidden');
      try {
        const updated = await window.DowtubeAuth.updateProfileName($('#profileNameInput').value);
        updateAuthUI();
        $('#profileName').textContent = updated.name;
        $('#profileAvatarLg').textContent = getInitials(updated.name);
        showToast('Display name updated!', 'success');
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
      }
    });
    $('#profilePasswordForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = $('#profileErrorBox');
      errBox.classList.add('hidden');
      try {
        await window.DowtubeAuth.changePassword({
          currentPassword: $('#profCurPw').value,
          newPassword: $('#profNewPw').value,
          confirmPassword: $('#profConfPw').value
        });
        $('#profilePasswordForm').reset();
        showToast('Password updated securely!', 'success');
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
      }
    });
    $('#openAdminLoginFromGuardBtn').addEventListener('click', () => openAuthModal('admin'));

    document.addEventListener('click', (e) => {
      const authTabBtn = e.target.closest('[data-auth-tab]');
      if (authTabBtn) {
        setAuthTab(authTabBtn.dataset.authTab);
        return;
      }
      const pwBtn = e.target.closest('[data-toggle-pw]');
      if (pwBtn) {
        const input = document.getElementById(pwBtn.dataset.togglePw);
        if (input) {
          const show = input.type === 'password';
          input.type = show ? 'text' : 'password';
          pwBtn.textContent = show ? 'Hide' : 'Show';
        }
      }
    });

    $('#signupPassword').addEventListener('input', (e) => {
      const res = window.DowtubeAuth.evaluatePasswordStrength(e.target.value);
      const fill = $('#pwStrengthFill');
      fill.style.width = e.target.value ? `${res.pct}%` : '0';
      fill.className = e.target.value ? res.level : '';
      $('#pwStrengthText').textContent = e.target.value ? res.label : '';
    });

    $('#userLoginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      showAuthError('');
      try {
        const user = await window.DowtubeAuth.login({
          email: $('#loginEmail').value,
          password: $('#loginPassword').value,
          remember: $('#loginRemember').checked
        });
        await syncHistoryFromServer();
        updateAuthUI();
        closeModal('authModal');
        $('#userLoginForm').reset();
        showToast(`Welcome back, ${user.name}!`, 'success');
      } catch (err) {
        showAuthError(err.message);
      }
    });

    $('#signUpForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      showAuthError('');
      try {
        const user = await window.DowtubeAuth.registerUser({
          name: $('#signupName').value,
          email: $('#signupEmail').value,
          password: $('#signupPassword').value,
          confirmPassword: $('#signupConfirm').value,
          role: 'user',
          remember: true
        });
        await syncHistoryFromServer();
        updateAuthUI();
        closeModal('authModal');
        $('#signUpForm').reset();
        $('#pwStrengthFill').style.width = '0';
        $('#pwStrengthText').textContent = '';
        showToast(`Account created! Signed in as ${user.name}.`, 'success');
      } catch (err) {
        showAuthError(err.message);
      }
    });

    $('#adminSetupForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      showAuthError('');
      try {
        const admin = await window.DowtubeAuth.registerUser({
          name: $('#adminSetupName').value,
          email: $('#adminSetupEmail').value,
          password: $('#adminSetupPassword').value,
          confirmPassword: $('#adminSetupConfirm').value,
          role: 'admin',
          remember: true
        });
        await syncHistoryFromServer();
        updateAuthUI();
        closeModal('authModal');
        $('#adminSetupForm').reset();
        switchTab('admin');
        showToast(`Admin account created! Welcome, ${admin.name}.`, 'success');
      } catch (err) {
        showAuthError(err.message);
      }
    });

    $('#adminLoginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      showAuthError('');
      try {
        const admin = await window.DowtubeAuth.login({
          email: $('#adminLoginEmail').value,
          password: $('#adminLoginPassword').value,
          expectedRole: 'admin',
          remember: $('#adminLoginRemember').checked
        });
        await syncHistoryFromServer();
        updateAuthUI();
        closeModal('authModal');
        $('#adminLoginForm').reset();
        switchTab('admin');
        showToast(`Signed in as Admin: ${admin.name}`, 'success');
      } catch (err) {
        showAuthError(err.message);
      }
    });

    // Admin Dashboard controls
    $('#adminUserSearch').addEventListener('input', (e) => {
      state.adminUserSearch = e.target.value;
      renderAdminPanel();
    });
    $('#adminExportAllCsvBtn').addEventListener('click', () => exportHistoryCsv(true));
    $('#adminClearAllHistoryBtn').addEventListener('click', () => {
      if (!state.history.length) return;
      confirmAction(
        'Clear All Activity',
        `Remove all ${state.history.length} history entries across all accounts?`,
        'Clear All',
        () => {
          deleteHistoryIds(state.history.map(h => h.id));
          renderAdminPanel();
          showToast('All activity cleared.');
        }
      );
    });
    $('#adminCreateUserBtn').addEventListener('click', () => {
      $('#adminCreateError').classList.add('hidden');
      $('#adminCreateForm').reset();
      openModal('adminCreateModal');
    });
    $('#adminCreateForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = $('#adminCreateError');
      errBox.classList.add('hidden');
      try {
        const created = await window.DowtubeAuth.registerUser({
          name: $('#acName').value,
          email: $('#acEmail').value,
          password: $('#acPassword').value,
          confirmPassword: $('#acPassword').value,
          role: $('#acRole').value,
          remember: true,
          autoLogin: false
        });
        closeModal('adminCreateModal');
        renderAdminPanel();
        showToast(`Created ${created.role} account: ${created.email}`, 'success');
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
      }
    });
    $('#adminUsersTbody').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-admin-act]');
      if (!btn) return;
      const uid = btn.dataset.uid;
      const act = btn.dataset.adminAct;
      try {
        if (act === 'role') {
          const updated = await window.DowtubeAuth.toggleUserRole(uid, btn.dataset.curRole);
          renderAdminPanel();
          showToast(`${updated.name} is now ${updated.role.toUpperCase()}.`, 'success');
        } else if (act === 'status') {
          const updated = await window.DowtubeAuth.toggleUserStatus(uid, btn.dataset.curStatus);
          renderAdminPanel();
          showToast(`${updated.name} is now ${updated.status}.`, 'info');
        } else if (act === 'delete') {
          confirmAction(
            'Delete Account',
            'Permanently delete this user account from Dowtube?',
            'Delete User',
            async () => {
              try {
                await window.DowtubeAuth.deleteUser(uid);
                renderAdminPanel();
                showToast('Account deleted.');
              } catch (err) {
                showToast(err.message, 'error');
              }
            }
          );
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Downloader
    $('#mediaUrlInput').addEventListener('input', updateDetectedChip);
    $('#clearUrlBtn').addEventListener('click', () => {
      $('#mediaUrlInput').value = '';
      updateDetectedChip();
      $('#analysisCard').classList.add('hidden');
      state.analyzedItem = null;
    });
    $('#pasteUrlBtn').addEventListener('click', async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          $('#mediaUrlInput').value = text.trim();
          updateDetectedChip();
        }
      } catch (_) {
        showToast('Clipboard access unavailable — paste directly into the box.', 'info');
        $('#mediaUrlInput').focus();
      }
    });
    $$('.platform-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        $('#mediaUrlInput').value = chip.dataset.sample || '';
        updateDetectedChip();
        $('#mediaUrlInput').focus();
      });
    });
    $('#urlForm').addEventListener('submit', handleAnalyzeUrl);
    $$('.seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.dlKind = btn.dataset.dlKind;
        $$('.seg-btn').forEach(b => b.classList.toggle('is-active', b === btn));
        renderQualityOptions();
      });
    });
    $('#qualityGrid').addEventListener('click', (e) => {
      const opt = e.target.closest('.quality-option');
      if (!opt) return;
      state.selectedQuality = opt.dataset.qid;
      renderQualityOptions();
    });
    $('#startDownloadBtn').addEventListener('click', handleStartDownload);

    // Image -> PDF
    bindDropzone($('#imgDropzone'), $('#imgFileInput'), addImageFiles);
    $('#addMoreImgsBtn').addEventListener('click', () => $('#imgFileInput').click());
    $('#clearImgsBtn').addEventListener('click', clearImages);
    $('#imagePreviewGrid').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-img-act]');
      if (!btn) return;
      const idx = Number(btn.dataset.idx);
      const act = btn.dataset.imgAct;
      if (act === 'del') {
        URL.revokeObjectURL(state.images[idx].url);
        state.images.splice(idx, 1);
      } else if (act === 'up' && idx > 0) {
        [state.images[idx - 1], state.images[idx]] = [state.images[idx], state.images[idx - 1]];
      } else if (act === 'down' && idx < state.images.length - 1) {
        [state.images[idx + 1], state.images[idx]] = [state.images[idx], state.images[idx + 1]];
      }
      renderImageGrid();
    });
    $('#convertImgPdfBtn').addEventListener('click', handleConvertImgPdf);

    // Audio converter
    bindDropzone($('#audioDropzone'), $('#audioFileInput'), (files) => setAudioFile(files[0]));
    $('#removeAudioBtn').addEventListener('click', clearAudioFile);
    $('#audioPreviewPlayer').addEventListener('loadedmetadata', () => {
      const d = $('#audioPreviewPlayer').duration;
      if (Number.isFinite(d) && d > 0) {
        state.audioDuration = d;
        $('#audioTrimStart').value = '0';
        $('#audioTrimEnd').value = d.toFixed(1);
        $('#audioTrimEnd').max = d.toFixed(1);
        $('#audioTrimStart').max = d.toFixed(1);
        $('#audioFileMeta').textContent = `${state.audioFile.type || 'Media'} • ${formatBytes(state.audioFile.size)} • ${formatDuration(d)}`;
      }
    });
    $('#audioGain').addEventListener('input', () => {
      $('#audioGainVal').textContent = `${$('#audioGain').value}%`;
    });
    $('#convertAudioBtn').addEventListener('click', handleConvertAudio);

    // PDF -> Word
    bindDropzone($('#pdfDropzone'), $('#pdfFileInput'), (files) => setPdfFile(files[0]));
    $('#removePdfBtn').addEventListener('click', clearPdfFile);
    $('#convertPdfWordBtn').addEventListener('click', handleConvertPdfWord);

    // History
    $$('.filter-pill').forEach(pill => {
      pill.addEventListener('click', () => {
        state.historyFilter = pill.dataset.filter;
        $$('.filter-pill').forEach(p => p.classList.toggle('is-active', p === pill));
        renderHistory();
      });
    });
    $('#historySearch').addEventListener('input', (e) => {
      state.historySearch = e.target.value;
      renderHistory();
    });
    $('#exportHistoryCsvBtn').addEventListener('click', () => exportHistoryCsv(false));
    $('#selectAllCheckbox').addEventListener('change', (e) => {
      const visible = getFilteredHistory();
      if (e.target.checked) visible.forEach(v => state.selectedHistoryIds.add(v.id));
      else visible.forEach(v => state.selectedHistoryIds.delete(v.id));
      renderHistory();
    });
    $('#historyList').addEventListener('change', (e) => {
      const cb = e.target.closest('[data-check-id]');
      if (!cb) return;
      const id = cb.dataset.checkId;
      if (cb.checked) state.selectedHistoryIds.add(id);
      else state.selectedHistoryIds.delete(id);
      renderHistory();
    });
    $('#historyList').addEventListener('click', (e) => {
      const delBtn = e.target.closest('[data-delete-id]');
      if (delBtn) {
        const id = delBtn.dataset.deleteId;
        const item = state.history.find(h => h.id === id);
        confirmAction(
          'Delete History Item',
          `Remove "${item ? item.title : 'this item'}" from your Dowtube download history?`,
          'Delete',
          () => {
            deleteHistoryIds([id]);
            showToast('Item deleted from history.');
          }
        );
        return;
      }
      const reBtn = e.target.closest('[data-redownload]');
      if (reBtn) {
        const info = state.sessionBlobs.get(reBtn.dataset.redownload);
        if (info) {
          const a = document.createElement('a');
          a.href = info.url;
          a.download = info.filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          showToast(`Downloading ${info.filename}`);
        }
      }
    });
    $('#deleteSelectedBtn').addEventListener('click', () => {
      const ids = Array.from(state.selectedHistoryIds);
      if (!ids.length) return;
      confirmAction(
        'Delete Selected Items',
        `Delete ${ids.length} selected item${ids.length === 1 ? '' : 's'} from download history?`,
        'Delete Selected',
        () => {
          deleteHistoryIds(ids);
          showToast(`Deleted ${ids.length} item${ids.length === 1 ? '' : 's'}.`);
        }
      );
    });
    $('#clearHistoryBtn').addEventListener('click', () => {
      const scoped = getScopedHistory();
      if (!scoped.length) return;
      confirmAction(
        'Clear History',
        `Permanently remove all ${scoped.length} visible items from your Dowtube download history?`,
        'Clear All',
        () => {
          deleteHistoryIds(scoped.map(h => h.id));
          showToast('Download history cleared.');
        }
      );
    });

    // Chat box
    $('#chatToggleBtn').addEventListener('click', () => {
      const isHidden = $('#chatDrawer').classList.contains('hidden');
      setChatOpen(isHidden);
    });
    const footerSupport = $('#footerSupportBtn');
    if (footerSupport) footerSupport.addEventListener('click', () => setChatOpen(true));
    const footerPrivacy = $('#footerPrivacyBtn');
    if (footerPrivacy) {
      footerPrivacy.addEventListener('click', () => {
        showToast('Dowtube processes Image→PDF, Audio, and PDF→Word locally in your browser.', 'info');
      });
    }
    $('#chatCloseBtn').addEventListener('click', () => setChatOpen(false));
    $('#chatClearBtn').addEventListener('click', () => {
      chatHistory = [{
        role: 'bot',
        text: 'Chat cleared. Ask me anything about Dowtube downloader, converters, or history!',
        time: formatFullDateTime().full
      }];
      saveChat();
      renderChat();
    });
    $('#chatForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $('#chatInput');
      const val = input.value;
      input.value = '';
      sendChatMessage(val);
    });
    $('#chatQuickActions').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-prompt]');
      if (!chip) return;
      sendChatMessage(chip.dataset.prompt);
    });
  }

  function init() {
    initTheme();
    loadHistory();
    updateAuthUI();
    renderQualityOptions();
    updateDetectedChip();
    updateClock();
    setInterval(updateClock, 1000);
    loadChat();
    bindEvents();
    initBackendCheck();
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.protocol === 'http:')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
