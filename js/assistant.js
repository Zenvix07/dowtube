/* ============================================================
   Dowtube Assistant — Domain-Scoped Chat Box Engine
   Answers strictly Dowtube website-relevant questions using live
   application state (history count, date/time/year, server mode).
   ============================================================ */

window.DowtubeAssistant = (() => {
  'use strict';

  function getReply(rawQuery, ctx) {
    const q = String(rawQuery || '').toLowerCase().trim();
    if (!q) {
      return {
        text: 'Ask me anything about Dowtube — downloading videos/audio, Image to PDF, PDF to Word, Audio Converter, or your Download History.'
      };
    }

    // Greetings
    if (/^(hi|hello|hey|good morning|good afternoon|good evening|namaste|help)\b/.test(q) && q.length < 28) {
      return {
        text: `Hello! I am the Dowtube Assistant.\nI can help you with:\n• Video & Audio Downloads (YouTube, Instagram Reels, WhatsApp, Twitter/X, Facebook, TikTok)\n• Image → PDF Conversion\n• Audio Converter & Video-to-Audio\n• PDF → Word (.docx) Conversion\n• Checking or deleting Download History\n\nYou currently have ${ctx.historyCount} item${ctx.historyCount === 1 ? '' : 's'} saved in History.`
      };
    }

    // Detect pasted media URL directly inside the chat box
    const urlMatch = String(rawQuery || '').match(/https?:\/\/[^\s]+/i);
    if (urlMatch) {
      const url = urlMatch[0];
      const lower = url.toLowerCase();
      let plat = 'Media Link';
      if (/(youtube\.com|youtu\.be)/.test(lower)) plat = 'YouTube';
      else if (/instagram\.com/.test(lower)) plat = 'Instagram Reels';
      else if (/(whatsapp\.com|wa\.me)/.test(lower)) plat = 'WhatsApp Status';
      else if (/(twitter\.com|x\.com|t\.co)/.test(lower)) plat = 'Twitter / X';
      else if (/(facebook\.com|fb\.watch)/.test(lower)) plat = 'Facebook';
      else if (/tiktok\.com/.test(lower)) plat = 'TikTok';
      else if (/vimeo\.com/.test(lower)) plat = 'Vimeo';
      else if (/\.(mp4|webm|mp3|wav|ogg|m4a|flac)(\?|#|$)/i.test(lower)) plat = 'Direct Media File';

      return {
        text: `I detected a ${plat} link! Tap the button below to load it into the Dowtube Downloader and pick your quality.`,
        action: { label: `Load in Downloader`, tab: 'downloader', url }
      };
    }

    // Date / Time / Year
    if (/(date|time|year|today|clock)/.test(q)) {
      return {
        text: `Current date & time on Dowtube:\n${ctx.dateTimeText}\n\nEvery download and conversion is automatically stamped with the exact date, time, and year inside your History tab.`,
        action: { label: 'Open History', tab: 'history' }
      };
    }

    // History check / delete / badge
    if (/(history|recent|saved|delete|remove|clear|badge|count|list)/.test(q)) {
      const latest = ctx.latestHistoryItem
        ? `\nMost recent item: "${ctx.latestHistoryItem.title}" (${ctx.latestHistoryItem.timestampText})`
        : '';
      return {
        text: `You currently have ${ctx.historyCount} item${ctx.historyCount === 1 ? '' : 's'} in Dowtube Download History.${latest}\n\nTo delete items:\n1. Open the History tab.\n2. Tick the checkboxes next to items (or "Select all visible items").\n3. Click "Delete Selected" or use "Delete" on a single item.\n4. Use "Clear All" to remove everything at once.`,
        action: { label: 'Go to History', tab: 'history' }
      };
    }

    // Image to PDF
    if (/(image|img|photo|jpg|jpeg|png|webp|pic).*(pdf)|image to pdf|img.*pdf/.test(q)) {
      return {
        text: 'How to convert Images to PDF on Dowtube:\n1. Open the "Image → PDF" tab.\n2. Drop or select one or more JPG, PNG, WebP, or GIF images.\n3. Reorder pages with the Up/Down arrows and choose A4, Letter, or Fit to Image.\n4. Select Portrait/Landscape orientation and Margin.\n5. Click "Convert & Download PDF".\n\nThis runs 100% locally in your browser — no external upload required.',
        action: { label: 'Open Image → PDF', tab: 'image-pdf' }
      };
    }

    // PDF to Word
    if (/(pdf).*(word|doc|docx)|pdf to word|convert pdf/.test(q)) {
      return {
        text: 'How to convert PDF to Word on Dowtube:\n1. Open the "PDF → Word" tab.\n2. Upload any PDF file.\n3. Dowtube extracts the embedded text right in your browser.\n4. Review or edit the text in the box if needed.\n5. Choose .docx (Word Document), .doc, or .txt and click "Download Word File".\n\nNote: Scanned image-only PDFs contain no selectable text stream and need OCR.',
        action: { label: 'Open PDF → Word', tab: 'pdf-word' }
      };
    }

    // Audio converter / Video to Audio
    if (/(audio|mp3|wav|music|sound|voice|extract|trim|ringtone)/.test(q)) {
      return {
        text: 'Dowtube Audio Converter & Video-to-Audio:\n1. Open the "Audio" tab.\n2. Upload an audio file (MP3, WAV, M4A, OGG, FLAC) or a video file (MP4, WebM).\n3. Preview playback, adjust Sample Rate (44.1 / 48 / 22.05 kHz), Stereo/Mono, Trim Start/End, and Volume Boost.\n4. Click "Convert & Download Audio" to export lossless 16-bit PCM WAV.\n\nRuns 100% locally in your browser!',
        action: { label: 'Open Audio Converter', tab: 'audio' }
      };
    }

    // Supported platforms & video downloading
    if (/(youtube|yt|insta|instagram|reel|whatsapp|status|twitter|x\.com|facebook|fb|tiktok|vimeo|platform|supported|site|download|video|link|url|server|backend)/.test(q)) {
      const modeLine = ctx.backendConnected
        ? `Status: Connected to local backend (${ctx.backendUrl}). Live extraction is ready.`
        : 'Status: Currently in Browser Mode. Direct video extraction from YouTube, Instagram, WhatsApp, Twitter/X, Facebook, and TikTok requires connecting the included optional local server (backend/server.py) via Settings.';
      return {
        text: `Dowtube supports:\n• YouTube (Videos & Shorts)\n• Instagram (Reels & Posts)\n• WhatsApp (Status videos/images)\n• Twitter / X (Videos & GIFs)\n• Facebook, TikTok, Vimeo\n• Direct media URLs (.mp4, .webm, .mp3, .wav, .ogg)\n\n${modeLine}`,
        action: { label: 'Open Downloader', tab: 'downloader' }
      };
    }

    // Mobile / Android / Desktop / Theme / Install
    if (/(android|phone|mobile|desktop|screen|responsive|pwa|install|app|dark|light|theme|night)/.test(q)) {
      return {
        text: 'Dowtube works smoothly on both Android phones and Desktop screens:\n• On Android, use the sticky bottom navigation bar with the History count badge.\n• Tap Chrome menu → "Add to Home screen" to install Dowtube like an app.\n• Use the sun/moon icon in the top header to switch between Light and Dark themes.'
      };
    }

    // About Dowtube
    if (/(dowtube|what can you do|feature|about|tool|snaptube)/.test(q)) {
      return {
        text: 'Dowtube is an all-in-one media downloader & file converter workspace featuring:\n1. Multi-platform Video/Audio Downloader (YouTube, Instagram Reels, WhatsApp, Twitter/X, Facebook, TikTok)\n2. Image → PDF Converter\n3. Audio Converter & Video-to-Audio Extractor\n4. PDF → Word (.docx / .doc / .txt) Converter\n5. Download History with live badge count, timestamps, checkboxes & delete\n6. Live Date, Time & Year display + Dark/Light Mode'
      };
    }

    // Login / Sign Up / Admin Login / Account
    if (/(login|log in|sign in|signin|sign up|signup|register|account|admin|password|logout|sign out|profile|dashboard)/.test(q)) {
      const statusText = ctx.currentUser
        ? `Current status: Signed in as ${ctx.currentUser.name} (${ctx.currentUser.role.toUpperCase()} — ${ctx.currentUser.email}).`
        : 'Current status: Not signed in (Guest mode).';
      return {
        text: `${statusText}\n\nDowtube Account options:\n• User Login — sign in with your email and password.\n• Sign Up — create a new user account with salted SHA-256 password hashing.\n• Admin Login — create the first Admin account (or sign in as Admin) to access the Admin Dashboard for managing users, roles, status, and all activity.\n\nClick "Sign In" (or your account chip) in the top-right header.`,
        action: ctx.currentUser && ctx.currentUser.role === 'admin'
          ? { label: 'Open Admin Dashboard', tab: 'admin' }
          : null
      };
    }

    // Off-topic guard: keep strictly relevant to Dowtube
    return {
      text: 'I am focused only on Dowtube website features and tools. Try asking about:\n• Supported platforms (YouTube, Instagram Reels, WhatsApp, Twitter/X)\n• Image to PDF conversion\n• PDF to Word conversion\n• Audio conversion & video-to-audio extraction\n• Checking or deleting Download History\n• Current date, time, and year'
    };
  }

  return { getReply };
})();
