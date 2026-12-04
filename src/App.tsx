/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  ShieldCheck,
  Send,
  CheckCircle2,
  AlertCircle,
  LightbulbOff,
  UserCheck,
  MessageSquare,
  ExternalLink,
  X,
  RotateCcw,
  Copy,
  Check,
  Loader2,
} from 'lucide-react';
import { User } from 'firebase/auth';
import {
  DateRosterEntry,
  DayOfWeekIndex,
  DEFAULT_WEEKLY_SCHEDULE,
  getRecommendedInspectorForDate,
  INSPECTORS,
  InspectionLogEntry,
  InspectorName,
  Language,
  OFFICIAL_DATE_ROSTER,
  PhotoSlotData,
  TRANSLATIONS,
} from './i18n';
import { PhotoUploadSlot } from './components/PhotoUploadSlot';
import { WeeklyScheduleCard } from './components/WeeklyScheduleCard';
import { GoogleSheetsPanel } from './components/GoogleSheetsPanel';
import {
  buildTelegramSummaryMessage,
  DEFAULT_TELEGRAM_CONFIG,
  maskSensitiveToken,
  PhotoSizesKb,
  sendTelegramPhotoAlbum,
  sendTelegramSummaryReport,
  TelegramDebugError,
} from './services/telegramService';
import {
  appendInspectionToGoogleSheets,
  createSecuritySpreadsheet,
  DEFAULT_GOOGLE_ACCOUNT,
  findOrCreateDefaultSecuritySpreadsheet,
  googleSignIn,
  initAuth,
  logout,
} from './services/googleSheetsService';

const STORAGE_KEYS = {
  LANG: 'temple_sec_lang_v1',
  ROSTER: 'temple_sec_roster_2026_11_25_v2',
  LOGS: 'temple_sec_logs_v1',
  SHEET_ID: 'temple_sec_sheet_id_v1',
  WEBHOOK_URL: 'temple_sec_webhook_url_v1',
};

export default function App() {
  // 1. Bilingual language state (Ko / Es)
  const [lang, setLang] = useState<Language>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.LANG);
    return saved === 'es' || saved === 'ko' ? saved : 'ko';
  });

  const t = TRANSLATIONS[lang];

  const handleLanguageChange = (newLang: Language) => {
    setLang(newLang);
    localStorage.setItem(STORAGE_KEYS.LANG, newLang);
  };

  // 2. Date & Official Roster (2026. 11. 25 ~ 12. 08) auto-recommendation
  const now = new Date();
  const todayIndex = now.getDay() as DayOfWeekIndex;
  const formattedDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(now.getDate()).padStart(2, '0')}`;

  const [roster, setRoster] = useState<DateRosterEntry[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.ROSTER);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return OFFICIAL_DATE_ROSTER;
  });

  const recommendedToday: InspectorName = getRecommendedInspectorForDate(
    formattedDate,
    todayIndex,
    roster,
    DEFAULT_WEEKLY_SCHEDULE
  );

  // 3. Inspection Form State
  const [selectedInspector, setSelectedInspector] = useState<InspectorName>(recommendedToday);
  const [photoSlot1, setPhotoSlot1] = useState<PhotoSlotData | null>(null); // 1. 대문
  const [photoSlot2, setPhotoSlot2] = useState<PhotoSlotData | null>(null); // 2. 현관문
  const [photoSlot3, setPhotoSlot3] = useState<PhotoSlotData | null>(null); // 3. 식당 철문
  const [lightsOffConfirmed, setLightsOffConfirmed] = useState<boolean>(false); // 4. 모든 불을 껐습니까? "네"
  const [notes, setNotes] = useState<string>('');

  // 4. Submission, Compression, Debug & Modal States
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitStage, setSubmitStage] = useState<
    'idle' | 'sending_photos' | 'sending_text' | 'saving_sheet' | 'done'
  >('idle');
  const [compressingSlots, setCompressingSlots] = useState<{
    1: boolean;
    2: boolean;
    3: boolean;
  }>({ 1: false, 2: false, 3: false });
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [debugError, setDebugError] = useState<TelegramDebugError | null>(null);
  const [copiedDebug, setCopiedDebug] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [previewModal, setPreviewModal] = useState<{ url: string; title: string } | null>(null);

  // 5. Google Sheets & Cumulative Logs State
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isCreatingSheet, setIsCreatingSheet] = useState(false);

  const [spreadsheetId, setSpreadsheetId] = useState<string>(() => {
    return localStorage.getItem(STORAGE_KEYS.SHEET_ID) || '';
  });

  const [webhookUrl, setWebhookUrl] = useState<string>(() => {
    return localStorage.getItem(STORAGE_KEYS.WEBHOOK_URL) || '';
  });

  const [logs, setLogs] = useState<InspectionLogEntry[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.LOGS);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return [];
  });

  useEffect(() => {
    const unsubscribe = initAuth(
      (user) => setGoogleUser(user),
      () => setGoogleUser(null)
    );
    return () => unsubscribe();
  }, []);

  const handleUpdateRoster = (newRoster: DateRosterEntry[]) => {
    setRoster(newRoster);
    localStorage.setItem(STORAGE_KEYS.ROSTER, JSON.stringify(newRoster));
  };

  const handleSpreadsheetIdChange = (val: string) => {
    setSpreadsheetId(val);
    localStorage.setItem(STORAGE_KEYS.SHEET_ID, val);
  };

  const handleWebhookUrlChange = (val: string) => {
    setWebhookUrl(val);
    localStorage.setItem(STORAGE_KEYS.WEBHOOK_URL, val);
  };

  const formatGoogleAuthNotice = (err: any): string => {
    const code = err?.code || '';
    const host = typeof window !== 'undefined' ? window.location.hostname : '';
    if (code === 'auth/unauthorized-domain' || String(err?.message || '').includes('unauthorized-domain')) {
      return lang === 'ko'
        ? `구글 로그인 건너뜀: 현재 도메인(${host || 'github.io'})이 Firebase 승인 도메인에 미등록 상태입니다. (Firebase Console → Authentication → Settings → Authorized domains에 "${host || 'yoan-kim.github.io'}" 추가 또는 하단 Google Sheets 패널의 Apps Script 웹훅 URL 사용)`
        : `Inicio de sesión omitido: el dominio (${host || 'github.io'}) no está autorizado en Firebase. Agregue "${host || 'yoan-kim.github.io'}" en Firebase Console o use la URL de Webhook de Apps Script.`;
    }
    if (code === 'auth/popup-blocked' || code === 'auth/popup-closed-by-user') {
      return lang === 'ko'
        ? '구글 로그인 팝업이 차단되었거나 닫혀 시트 연동을 건너뛰었습니다. (인앱 브라우저에서는 하단 Apps Script 웹훅 URL 사용을 권장합니다.)'
        : 'Ventana de Google bloqueada o cerrada. Se omitió Google Sheets (use Webhook en navegadores integrados).';
    }
    return err?.message || 'Google Sign-In failed';
  };

  const handleGoogleSignIn = async () => {
    setIsSigningIn(true);
    setSubmitError(null);
    try {
      const res = await googleSignIn();
      if (res) {
        setGoogleUser(res.user);
        // Automatically locate or create the default security spreadsheet in kya98920933@gmail.com's Drive
        if (!spreadsheetId.trim()) {
          setIsCreatingSheet(true);
          try {
            const resolved = await findOrCreateDefaultSecuritySpreadsheet(res.accessToken);
            handleSpreadsheetIdChange(resolved.spreadsheetId);
          } finally {
            setIsCreatingSheet(false);
          }
        }
      }
    } catch (err: any) {
      setSubmitError(formatGoogleAuthNotice(err));
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleGoogleLogout = async () => {
    await logout();
    setGoogleUser(null);
  };

  const handleCreateNewSpreadsheet = async () => {
    setIsCreatingSheet(true);
    setSubmitError(null);
    try {
      let tokenUser = googleUser;
      let accessToken: string | null = null;
      if (!tokenUser) {
        const res = await googleSignIn();
        if (res) {
          setGoogleUser(res.user);
          accessToken = res.accessToken;
        }
      } else {
        const { getAccessToken } = await import('./services/googleSheetsService');
        accessToken = await getAccessToken();
      }

      if (!accessToken) {
        throw new Error('Google authentication token required.');
      }

      const created = await createSecuritySpreadsheet(accessToken);
      handleSpreadsheetIdChange(created.spreadsheetId);
    } catch (err: any) {
      setSubmitError(err?.message || 'Failed to create Google Spreadsheet');
    } finally {
      setIsCreatingSheet(false);
    }
  };

  const isAnyCompressing = compressingSlots[1] || compressingSlots[2] || compressingSlots[3];

  // Strict Validation Gate: All 3 compressed photo Blobs + 4th lights-off "Yes" checkbox must be completed
  const isAllValid = Boolean(
    selectedInspector &&
      photoSlot1?.blob &&
      photoSlot2?.blob &&
      photoSlot3?.blob &&
      lightsOffConfirmed === true
  );

  const missingItems: string[] = [];
  if (!photoSlot1?.blob) missingItems.push(`01. ${t.slot1Title}`);
  if (!photoSlot2?.blob) missingItems.push(`02. ${t.slot2Title}`);
  if (!photoSlot3?.blob) missingItems.push(`03. ${t.slot3Title}`);
  if (!lightsOffConfirmed) {
    missingItems.push(lang === 'ko' ? '04. 소등 최종 확인 체크' : '04. Confirmación de luces apagadas');
  }

  const completedCount =
    (photoSlot1?.blob ? 1 : 0) +
    (photoSlot2?.blob ? 1 : 0) +
    (photoSlot3?.blob ? 1 : 0) +
    (lightsOffConfirmed ? 1 : 0);

  const handleTriggerSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAllValid || isSubmitting || isAnyCompressing) return;
    setShowConfirmModal(true);
  };

  const formatDebugErrorText = (err: TelegramDebugError): string => {
    const safeDesc = maskSensitiveToken(err.description, DEFAULT_TELEGRAM_CONFIG.botToken);
    return [
      `[Telegram 전송 디버그 리포트 | ${err.timestamp}]`,
      `1. 실패 단계: ${err.stage}`,
      `2. HTTP 상태 코드: ${err.httpStatus}`,
      `3. Telegram error_code / description: ${err.errorCode ?? 'N/A'} | ${safeDesc}`,
      `4. 적용된 chat_id / message_thread_id: ${err.chatId} / ${err.messageThreadId}`,
      `5. 압축 후 사진 크기 (KB): 1. 대문(door1.jpg) ${err.photoSizesKb.door1} KB | 2. 현관문(door2.jpg) ${err.photoSizesKb.door2} KB | 3. 식당 철문(door3.jpg) ${err.photoSizesKb.door3} KB`,
    ].join('\n');
  };

  const handleCopyDebugError = async () => {
    if (!debugError) return;
    try {
      await navigator.clipboard.writeText(formatDebugErrorText(debugError));
      setCopiedDebug(true);
      setTimeout(() => setCopiedDebug(false), 2500);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const executeReportSubmission = async (options?: { connectGoogleFirst?: boolean }) => {
    if (!photoSlot1?.blob || !photoSlot2?.blob || !photoSlot3?.blob || !lightsOffConfirmed) return;

    setShowConfirmModal(false);
    setIsSubmitting(true);
    setSubmitError(null);
    setDebugError(null);
    setCopiedDebug(false);

    const submitTime = new Date();
    const timeStr = submitTime.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    const dayOfWeekKo = TRANSLATIONS.ko.days[todayIndex];
    const dayOfWeekEs = TRANSLATIONS.es.days[todayIndex];

    const photoSizesKb: PhotoSizesKb = {
      door1: photoSlot1.sizeKb,
      door2: photoSlot2.sizeKb,
      door3: photoSlot3.sizeKb,
    };

    let activeStage: 'sendMediaGroup' | 'sendMessage' = 'sendMediaGroup';

    try {
      // Optional Google Sheets OAuth: strictly isolated so auth/unauthorized-domain or popup issues
      // on GitHub Pages / Telegram in-app browsers NEVER block Telegram photo + text reporting!
      let freshToken: string | null = null;
      if (options?.connectGoogleFirst && !googleUser) {
        try {
          const authRes = await googleSignIn();
          if (authRes) {
            setGoogleUser(authRes.user);
            freshToken = authRes.accessToken;
          }
        } catch (authErr: any) {
          setSubmitError(formatGoogleAuthNotice(authErr));
        }
      }

      // STEP 1 (방식 B): Send 3 ultra-lightweight compressed photos as a single Telegram album
      activeStage = 'sendMediaGroup';
      setSubmitStage('sending_photos');
      const albumRes = await sendTelegramPhotoAlbum({
        door1: photoSlot1.blob,
        door2: photoSlot2.blob,
        door3: photoSlot3.blob,
        sizesKb: photoSizesKb,
      });

      if (!albumRes.ok) {
        // Strictly abort Step 2 if Step 1 fails
        setDebugError(
          albumRes.debugError || {
            stage: 'sendMediaGroup',
            httpStatus: 'Unknown',
            errorCode: 'ALBUM_SEND_FAILED',
            description: '사진 3장 앨범 전송(sendMediaGroup)에 실패했습니다.',
            chatId: DEFAULT_TELEGRAM_CONFIG.chatId,
            messageThreadId: DEFAULT_TELEGRAM_CONFIG.messageThreadId,
            photoSizesKb,
            timestamp: new Date().toLocaleTimeString(),
          }
        );
        setSubmitStage('idle');
        return;
      }

      // STEP 2 (방식 B): Only after Step 1 succeeds, send the bilingual (Ko + Es) text report
      activeStage = 'sendMessage';
      setSubmitStage('sending_text');
      const cleanExistingSheetId = spreadsheetId.includes('/spreadsheets/d/')
        ? spreadsheetId.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/)?.[1] || spreadsheetId
        : spreadsheetId.trim();
      const existingSheetUrl = cleanExistingSheetId
        ? `https://docs.google.com/spreadsheets/d/${cleanExistingSheetId}/edit`
        : undefined;

      const telegramRes = await sendTelegramSummaryReport(
        {
          inspector: selectedInspector,
          dateStr: formattedDate,
          timeStr,
          dayOfWeekKo,
          dayOfWeekEs,
          notes,
          sheetUrl: existingSheetUrl,
        },
        photoSizesKb
      );

      if (!telegramRes.ok) {
        setDebugError(
          telegramRes.debugError || {
            stage: 'sendMessage',
            httpStatus: 'Unknown',
            errorCode: 'MESSAGE_SEND_FAILED',
            description: maskSensitiveToken(
              telegramRes.error || '텍스트 보고 메시지 전송(sendMessage)에 실패했습니다.',
              DEFAULT_TELEGRAM_CONFIG.botToken
            ),
            chatId: DEFAULT_TELEGRAM_CONFIG.chatId,
            messageThreadId: DEFAULT_TELEGRAM_CONFIG.messageThreadId,
            photoSizesKb,
            timestamp: new Date().toLocaleTimeString(),
          }
        );
        setSubmitStage('idle');
        return;
      }

      // STEP 3: Save text-only inspection record to Google Sheets & persist local log history
      // Isolated so any Sheets/storage issue never invalidates a completed Telegram report
      setSubmitStage('saving_sheet');
      const newEntry: InspectionLogEntry = {
        id: `log_${Date.now()}`,
        dateStr: formattedDate,
        timeStr,
        dayOfWeekKo,
        dayOfWeekEs,
        inspector: selectedInspector,
        photos: {
          mainGate: photoSlot1.dataUrl,
          frontDoor: photoSlot2.dataUrl,
          diningIronDoor: photoSlot3.dataUrl,
        },
        lightsOffConfirmed: true,
        notes: notes.trim(),
        telegramSent: true,
        sheetsSynced: false,
      };

      try {
        const sheetSyncRes = await appendInspectionToGoogleSheets(newEntry, {
          spreadsheetId,
          webhookUrl,
          accessToken: freshToken,
        });

        newEntry.sheetsSynced = sheetSyncRes.synced;
        newEntry.sheetRowMode = sheetSyncRes.mode || 'local';

        if (sheetSyncRes.spreadsheetId) {
          handleSpreadsheetIdChange(sheetSyncRes.spreadsheetId);
        }
      } catch (sheetErr: any) {
        console.warn('Non-blocking Google Sheets sync warning:', sheetErr);
      }

      const updatedLogs = [newEntry, ...logs].slice(0, 30);
      setLogs(updatedLogs);
      try {
        localStorage.setItem(STORAGE_KEYS.LOGS, JSON.stringify(updatedLogs));
      } catch {
        try {
          localStorage.setItem(STORAGE_KEYS.LOGS, JSON.stringify(updatedLogs.slice(0, 10)));
        } catch {
          // Ignore quota error in private browsing
        }
      }

      setSubmitStage('done');
      setSubmitSuccess(true);
    } catch (err: any) {
      const safeMsg = maskSensitiveToken(
        err?.message || 'Unexpected error during report submission',
        DEFAULT_TELEGRAM_CONFIG.botToken
      );
      setDebugError({
        stage: activeStage,
        httpStatus: 'Client Exception',
        errorCode: 'UNEXPECTED_EXCEPTION',
        description: safeMsg,
        chatId: DEFAULT_TELEGRAM_CONFIG.chatId,
        messageThreadId: DEFAULT_TELEGRAM_CONFIG.messageThreadId,
        photoSizesKb,
        timestamp: new Date().toLocaleTimeString(),
      });
      setSubmitStage('idle');
    } finally {
      setIsSubmitting(false);
    }
  };

  const resetFormForNewInspection = () => {
    setPhotoSlot1(null);
    setPhotoSlot2(null);
    setPhotoSlot3(null);
    setLightsOffConfirmed(false);
    setNotes('');
    setSubmitSuccess(false);
    setSubmitError(null);
    setDebugError(null);
    setSubmitStage('idle');
  };

  const previewTelegramText = buildTelegramSummaryMessage({
    inspector: selectedInspector,
    dateStr: formattedDate,
    timeStr: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    dayOfWeekKo: TRANSLATIONS.ko.days[todayIndex],
    dayOfWeekEs: TRANSLATIONS.es.days[todayIndex],
    notes,
  }).replace(/\*/g, '');

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar Contract: Zone 1 (Brand) — Zone 2 (Nav Links) — Zone 3 (Bilingual Language Switcher) */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 sm:px-8 py-3.5 flex items-center justify-between gap-4 sm:gap-8">
        {/* Zone 1: Single wordmark */}
        <a
          href="#inspection-form"
          className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          {t.appTitle}
        </a>

        {/* Zone 2: Concise single-line navigation links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <a
            href="#inspection-form"
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            {t.navInspection}
          </a>
          <a
            href="#weekly-schedule"
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            {t.navSchedule}
          </a>
          <a
            href="#sheets-log"
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            {t.navSheetLog}
          </a>
        </nav>

        {/* Zone 3: Language Switcher Tab (Ko / Es) */}
        <div
          role="tablist"
          aria-label="Language Switcher"
          className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200/80 shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={lang === 'ko'}
            onClick={() => handleLanguageChange('ko')}
            className={`min-h-[34px] px-3 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer whitespace-nowrap shrink-0 ${
              lang === 'ko'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.langKo}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={lang === 'es'}
            onClick={() => handleLanguageChange('es')}
            className={`min-h-[34px] px-3 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer whitespace-nowrap shrink-0 ${
              lang === 'es'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.langEs}
          </button>
        </div>
      </header>

      {/* Main Content Container: Full 1440px Responsive 2-Column Architecture */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-8">
        {/* Top Context Strip: Date, Day-of-Week Recommended Inspector, and Progress */}
        <section className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-medium">
              <span className="font-mono-tabular font-semibold text-slate-800">
                {formattedDate} ({t.days[todayIndex]})
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {t.recommendedInspector}:{' '}
                <strong className="text-blue-700">{recommendedToday}</strong>
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
              {t.appTitle} — {t.appSubtitle}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <div className="text-right">
              <div className="text-xs font-medium text-slate-500">
                {lang === 'ko' ? '필수 점검 진행률' : 'Progreso de Inspección'}
              </div>
              <div className="text-lg font-extrabold font-mono-tabular text-slate-900">
                {completedCount} / 4{' '}
                <span className="text-xs font-semibold text-slate-500">
                  ({Math.round((completedCount / 4) * 100)}%)
                </span>
              </div>
            </div>

            {googleUser ? (
              <a
                href={
                  spreadsheetId.trim()
                    ? `https://docs.google.com/spreadsheets/d/${
                        spreadsheetId.includes('/spreadsheets/d/')
                          ? spreadsheetId.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/)?.[1] ||
                            spreadsheetId
                          : spreadsheetId.trim()
                      }/edit`
                    : '#sheets-log'
                }
                target={spreadsheetId.trim() ? '_blank' : undefined}
                rel={spreadsheetId.trim() ? 'noopener noreferrer' : undefined}
                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-xs font-semibold text-emerald-800 flex items-center gap-1.5 whitespace-nowrap"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                <span>
                  {lang === 'ko' ? '구글 시트 연결됨' : 'Sheets Conectado'}
                </span>
              </a>
            ) : (
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={isSigningIn}
                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <span>
                  {isSigningIn
                    ? '...'
                    : lang === 'ko'
                    ? `구글 시트 연결 (${DEFAULT_GOOGLE_ACCOUNT.split('@')[0]})`
                    : `Conectar Sheets (${DEFAULT_GOOGLE_ACCOUNT.split('@')[0]})`}
                </span>
              </button>
            )}

            <a
              href={DEFAULT_TELEGRAM_CONFIG.topicUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5 text-blue-600" />
              <span>Telegram (23703)</span>
            </a>
          </div>
        </section>

        {/* Primary 2-Column Split: Left = 4-Step Inspection Form | Right = Weekly Schedule & Telegram Preview */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT COLUMN (7 cols): 00 Inspector Dropdown + 01-03 Photo Slots + 04 Lights Checkbox + Submit */}
          <form
            id="inspection-form"
            onSubmit={handleTriggerSubmit}
            className="lg:col-span-7 space-y-6"
          >
            {/* Step 00: Inspector Dropdown with Day-of-Week Auto-Suggestion */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <UserCheck className="w-5 h-5 text-blue-700 shrink-0" />
                    <h2 className="text-base font-bold text-slate-900">
                      {t.inspectorSectionTitle}
                    </h2>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">{t.inspectorSectionDesc}</p>
                </div>

                {selectedInspector !== recommendedToday && (
                  <button
                    type="button"
                    onClick={() => setSelectedInspector(recommendedToday)}
                    className="self-start sm:self-auto px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {t.applyRecommended} ({recommendedToday})
                  </button>
                )}
              </div>

              <div className="space-y-2">
                <div className="relative">
                  <select
                    aria-label={t.inspectorSectionTitle}
                    value={selectedInspector}
                    onChange={(e) => setSelectedInspector(e.target.value as InspectorName)}
                    className="w-full min-h-[52px] px-4 py-3 rounded-xl border border-slate-300 bg-slate-50/50 hover:bg-white text-base font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 transition-colors cursor-pointer"
                  >
                    {INSPECTORS.map((name) => (
                      <option key={name} value={name}>
                        {name}
                        {name === recommendedToday
                          ? lang === 'ko'
                            ? ` — ★ 오늘(${t.days[todayIndex]}) 담당 추천`
                            : ` — ★ Recomendado hoy (${t.days[todayIndex]})`
                          : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <p className="text-xs text-slate-500">{t.changeInspectorHint}</p>
              </div>
            </div>

            {/* Steps 01, 02, 03: Three Security Door Photo Upload & Direct Camera Capture Slots */}
            <div className="space-y-4">
              <div className="px-1">
                <h2 className="text-base font-bold text-slate-900">{t.photoSectionTitle}</h2>
                <p className="text-xs text-slate-500 mt-0.5">{t.photoSectionDesc}</p>
              </div>

              {/* 1. 대문 (Puerta Principal) */}
              <PhotoUploadSlot
                slotNumber={1}
                title={t.slot1Title}
                subtitle={t.slot1Subtitle}
                lang={lang}
                photo={photoSlot1}
                onPhotoChange={setPhotoSlot1}
                onCompressingChange={(c) =>
                  setCompressingSlots((prev) => ({ ...prev, 1: c }))
                }
                onPreviewImage={(url, title) => setPreviewModal({ url, title })}
              />

              {/* 2. 현관문 (Puerta de Entrada) */}
              <PhotoUploadSlot
                slotNumber={2}
                title={t.slot2Title}
                subtitle={t.slot2Subtitle}
                lang={lang}
                photo={photoSlot2}
                onPhotoChange={setPhotoSlot2}
                onCompressingChange={(c) =>
                  setCompressingSlots((prev) => ({ ...prev, 2: c }))
                }
                onPreviewImage={(url, title) => setPreviewModal({ url, title })}
              />

              {/* 3. 식당 철문 (Puerta de Hierro del Comedor) */}
              <PhotoUploadSlot
                slotNumber={3}
                title={t.slot3Title}
                subtitle={t.slot3Subtitle}
                lang={lang}
                photo={photoSlot3}
                onPhotoChange={setPhotoSlot3}
                onCompressingChange={(c) =>
                  setCompressingSlots((prev) => ({ ...prev, 3: c }))
                }
                onPreviewImage={(url, title) => setPreviewModal({ url, title })}
              />
            </div>

            {/* Step 04: Mandatory Single "Yes (네 / Sí)" Checkbox for Turning Off All Unnecessary Lights */}
            <div
              className={`rounded-2xl border p-5 sm:p-6 transition-colors space-y-4 ${
                lightsOffConfirmed
                  ? 'bg-white border-emerald-300'
                  : 'bg-white border-slate-200'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center justify-center w-6 h-6 rounded-md text-xs font-mono-tabular font-semibold ${
                      lightsOffConfirmed
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-900 text-white'
                    }`}
                  >
                    04
                  </span>
                  <h2 className="text-base font-bold text-slate-900">{t.section4Title}</h2>
                </div>
                <LightbulbOff
                  className={`w-5 h-5 shrink-0 ${
                    lightsOffConfirmed ? 'text-emerald-600' : 'text-amber-600'
                  }`}
                />
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-3">
                <p className="text-sm sm:text-base font-bold text-slate-900 leading-snug">
                  “{t.section4Question}”
                </p>

                {/* Single unique "네 / Sí" checkbox with generous 52px touch hitbox */}
                <label
                  htmlFor="lights-off-yes-checkbox"
                  className={`min-h-[54px] px-4 py-3 rounded-xl border flex items-center gap-3.5 cursor-pointer select-none transition-all ${
                    lightsOffConfirmed
                      ? 'bg-emerald-50/90 border-emerald-500 text-emerald-950 shadow-2xs'
                      : 'bg-white border-slate-300 hover:border-slate-400 text-slate-900'
                  }`}
                >
                  <input
                    id="lights-off-yes-checkbox"
                    type="checkbox"
                    checked={lightsOffConfirmed}
                    onChange={(e) => setLightsOffConfirmed(e.target.checked)}
                    className="w-5 h-5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600 cursor-pointer shrink-0"
                  />
                  <span className="text-sm sm:text-base font-bold">
                    {t.section4YesLabel}
                  </span>
                </label>

                {!lightsOffConfirmed && (
                  <p className="text-xs text-amber-700 font-medium flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.section4RequiredWarning}</span>
                  </p>
                )}
              </div>

              {/* Optional Remarks / Notes Field */}
              <div className="pt-2 space-y-1.5">
                <label
                  htmlFor="optional-notes"
                  className="text-xs font-semibold text-slate-700 block"
                >
                  {t.notesLabel}
                </label>
                <textarea
                  id="optional-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t.notesPlaceholder}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            {/* Pre-flight Requirement Checklist & Bottom Telegram Submit Button */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
              <div className="space-y-2">
                <h3 className="text-xs font-bold text-slate-600">
                  {t.checklistHeading}
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                  {[
                    { label: `${t.checkItemInspector} (${selectedInspector})`, ok: Boolean(selectedInspector) },
                    { label: t.checkItemSlot1, ok: Boolean(photoSlot1) },
                    { label: t.checkItemSlot2, ok: Boolean(photoSlot2) },
                    { label: t.checkItemSlot3, ok: Boolean(photoSlot3) },
                    { label: t.checkItemLights, ok: lightsOffConfirmed },
                  ].map((item, idx) => (
                    <div
                      key={idx}
                      className={`p-2 rounded-lg border flex items-center gap-1.5 font-medium ${
                        item.ok
                          ? 'bg-emerald-50/60 border-emerald-200 text-emerald-800'
                          : 'bg-slate-50 border-slate-200 text-slate-500'
                      }`}
                    >
                      <CheckCircle2
                        className={`w-3.5 h-3.5 shrink-0 ${
                          item.ok ? 'text-emerald-600' : 'text-slate-300'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </div>
                  ))}
                </div>
              </div>

              {submitError && (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{submitError}</span>
                </div>
              )}

              {submitSuccess ? (
                <div className="p-5 rounded-xl bg-emerald-50 border border-emerald-300 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0" />
                    <div>
                      <h4 className="text-sm font-bold text-emerald-950">
                        {lang === 'ko'
                          ? '전송 완료 — 사진 3장 및 한·서 보고 메시지 전송 성공'
                          : 'Envío completado — 3 fotos e informe bilingüe enviados'}
                      </h4>
                      <p className="text-xs text-emerald-800 mt-1">
                        {t.submitSuccessDesc}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={resetFormForNewInspection}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{t.newInspectionBtn}</span>
                    </button>
                    <a
                      href={DEFAULT_TELEGRAM_CONFIG.topicUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-emerald-300 hover:bg-emerald-100/50 text-emerald-900 text-xs font-bold flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Telegram (23703)</span>
                    </a>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <button
                    type="submit"
                    disabled={!isAllValid || isSubmitting || isAnyCompressing}
                    className={`w-full min-h-[56px] px-6 py-3.5 rounded-xl text-sm sm:text-base font-bold flex items-center justify-center gap-2.5 transition-all ${
                      isAllValid && !isSubmitting && !isAnyCompressing
                        ? 'bg-blue-700 hover:bg-blue-800 active:scale-[0.99] text-white shadow-md shadow-blue-900/10 cursor-pointer'
                        : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                    }`}
                  >
                    {isSubmitting || isAnyCompressing ? (
                      <Loader2 className="w-5 h-5 shrink-0 animate-spin" />
                    ) : (
                      <Send className="w-5 h-5 shrink-0" />
                    )}
                    <span>
                      {isAnyCompressing
                        ? lang === 'ko'
                          ? '사진 압축 중...'
                          : 'Comprimiendo fotos...'
                        : submitStage === 'sending_photos'
                        ? lang === 'ko'
                          ? '사진 3장 전송 중 (1/2)...'
                          : 'Enviando 3 fotos (1/2)...'
                        : submitStage === 'sending_text'
                        ? lang === 'ko'
                          ? '보고 메시지 전송 중 (2/2)...'
                          : 'Enviando informe de texto (2/2)...'
                        : submitStage === 'saving_sheet'
                        ? lang === 'ko'
                          ? '구글 시트 기록 중...'
                          : 'Guardando registro en Sheets...'
                        : submitStage === 'done'
                        ? lang === 'ko'
                          ? '전송 완료'
                          : 'Envío completado'
                        : isAllValid
                        ? t.submitBtnReady
                        : t.submitBtnDisabled}
                    </span>
                  </button>

                  {/* Clear Missing Requirement Guide below disabled button */}
                  {!isAllValid && !isAnyCompressing && (
                    <div className="p-3 rounded-xl bg-amber-50/90 border border-amber-200 text-amber-900 text-xs space-y-1">
                      <p className="font-semibold flex items-center gap-1.5">
                        <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>
                          {lang === 'ko'
                            ? '사진 3장을 모두 업로드하고 소등 확인을 체크해야 전송할 수 있습니다.'
                            : 'Debe subir las 3 fotos y marcar la confirmación de luces apagadas para enviar.'}
                        </span>
                      </p>
                      <p className="text-[11px] text-amber-800 pl-5.5">
                        {lang === 'ko' ? '누락된 항목:' : 'Elementos faltantes:'}{' '}
                        <strong className="font-bold">{missingItems.join(', ')}</strong>
                      </p>
                    </div>
                  )}

                  {/* Masked Red Debug Error Box on Telegram Failure */}
                  {debugError && (
                    <div className="p-4 rounded-xl bg-rose-50 border border-rose-300 text-rose-950 space-y-3">
                      <div className="flex items-center justify-between gap-2 pb-2 border-b border-rose-200">
                        <div className="flex items-center gap-1.5">
                          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                          <h4 className="text-xs font-bold text-rose-900">
                            {lang === 'ko'
                              ? '텔레그램 전송 오류 디버그 리포트'
                              : 'Informe de depuración de error de Telegram'}
                          </h4>
                        </div>
                        <button
                          type="button"
                          onClick={handleCopyDebugError}
                          className="min-h-[34px] px-3 py-1 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
                        >
                          {copiedDebug ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {copiedDebug
                              ? lang === 'ko'
                                ? '복사됨'
                                : 'Copiado'
                              : lang === 'ko'
                              ? '에러 내용 복사'
                              : 'Copiar error'}
                          </span>
                        </button>
                      </div>

                      <dl className="grid grid-cols-1 gap-1.5 text-xs">
                        <div className="flex flex-wrap gap-x-2">
                          <dt className="font-semibold text-rose-800">1. 실패 단계:</dt>
                          <dd className="font-mono-tabular font-bold text-rose-950">
                            {debugError.stage}
                          </dd>
                        </div>
                        <div className="flex flex-wrap gap-x-2">
                          <dt className="font-semibold text-rose-800">2. HTTP 상태 코드:</dt>
                          <dd className="font-mono-tabular font-bold text-rose-950">
                            {debugError.httpStatus}
                          </dd>
                        </div>
                        <div className="space-y-0.5">
                          <dt className="font-semibold text-rose-800">
                            3. API error_code / description 원문:
                          </dt>
                          <dd className="p-2 rounded-lg bg-white/80 border border-rose-200 font-mono-tabular text-[11px] text-rose-950 break-words">
                            [{debugError.errorCode ?? 'N/A'}]{' '}
                            {maskSensitiveToken(
                              debugError.description,
                              DEFAULT_TELEGRAM_CONFIG.botToken
                            )}
                          </dd>
                        </div>
                        <div className="flex flex-wrap gap-x-2">
                          <dt className="font-semibold text-rose-800">
                            4. chat_id / message_thread_id:
                          </dt>
                          <dd className="font-mono-tabular text-rose-950">
                            {debugError.chatId} / {debugError.messageThreadId}
                          </dd>
                        </div>
                        <div className="space-y-0.5">
                          <dt className="font-semibold text-rose-800">
                            5. 압축 후 사진 크기 (KB):
                          </dt>
                          <dd className="font-mono-tabular text-[11px] text-rose-950">
                            1. 대문 (door1.jpg): <strong>{debugError.photoSizesKb.door1} KB</strong>
                            {' · '}2. 현관문 (door2.jpg):{' '}
                            <strong>{debugError.photoSizesKb.door2} KB</strong>
                            {' · '}3. 식당 철문 (door3.jpg):{' '}
                            <strong>{debugError.photoSizesKb.door3} KB</strong>
                          </dd>
                        </div>
                      </dl>
                    </div>
                  )}
                </div>
              )}

              <p className="text-[11px] text-slate-500 text-center">
                {t.telegramTargetInfo}
              </p>
            </div>
          </form>

          {/* RIGHT COLUMN (5 cols): Weekly Schedule Assignment Table & Telegram Esdras Message Preview */}
          <div id="weekly-schedule" className="lg:col-span-5 space-y-6">
            <WeeklyScheduleCard
              lang={lang}
              todayDateStr={formattedDate}
              todayIndex={todayIndex}
              roster={roster}
              selectedInspector={selectedInspector}
              onSelectInspector={setSelectedInspector}
              onUpdateRoster={handleUpdateRoster}
            />

            {/* Live Preview of Esdras Bot Message to Topic 23703 */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-blue-700" />
                  <h3 className="text-sm font-bold text-slate-900">
                    {t.telegramPreviewLabel}
                  </h3>
                </div>
                <span className="text-[11px] font-mono-tabular text-slate-500">
                  Bot: Esdras · Topic #23703
                </span>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-900 text-slate-100 text-xs leading-relaxed whitespace-pre-wrap font-sans">
                {previewTelegramText}
              </div>
            </div>
          </div>
        </div>

        {/* Full-Width Bottom Section: Google Spreadsheets Cumulative Log Table & Setup */}
        <section id="sheets-log">
          <GoogleSheetsPanel
            lang={lang}
            logs={logs}
            googleUser={googleUser}
            isSigningIn={isSigningIn}
            isCreatingSheet={isCreatingSheet}
            spreadsheetId={spreadsheetId}
            webhookUrl={webhookUrl}
            onSpreadsheetIdChange={handleSpreadsheetIdChange}
            onWebhookUrlChange={handleWebhookUrlChange}
            onGoogleSignIn={handleGoogleSignIn}
            onGoogleLogout={handleGoogleLogout}
            onCreateNewSheet={handleCreateNewSpreadsheet}
            onPreviewImage={(url, title) => setPreviewModal({ url, title })}
          />
        </section>
      </main>

      {/* Mandatory User Confirmation Dialog before Mutating Google Sheets */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-6 h-6 text-blue-700 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {t.confirmSyncModalTitle}
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  {t.confirmSyncModalDesc}
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
              <div>
                <strong>{t.tableColDate}:</strong> {formattedDate} ({t.days[todayIndex]})
              </div>
              <div>
                <strong>{t.tableColInspector}:</strong> {selectedInspector}
              </div>
              <div>
                <strong>{t.tableColPhotos}:</strong> 1. {t.slot1Title} · 2. {t.slot2Title} · 3.{' '}
                {t.slot3Title}
              </div>
              <div>
                <strong>{t.tableColLights}:</strong> {t.lightsYesBadge}
              </div>
              <div className="pt-1 border-t border-slate-200/80 text-slate-700">
                <strong>Google Sheets:</strong>{' '}
                <span className="font-mono-tabular">
                  {googleUser?.email || DEFAULT_GOOGLE_ACCOUNT}
                </span>
                {googleUser ? (
                  <span className="text-emerald-700 font-semibold">
                    {' '}
                    ({lang === 'ko' ? '연결됨' : 'Conectado'})
                  </span>
                ) : webhookUrl.trim().startsWith('https://script.google.com') ? (
                  <span className="text-emerald-700 font-semibold"> (Webhook)</span>
                ) : (
                  <span className="text-amber-700 font-semibold">
                    {' '}
                    ({lang === 'ko' ? '전송 시 구글 계정 1회 승인 필요' : 'Requiere inicio de sesión'})
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                {t.cancelBtn}
              </button>

              {!googleUser && !webhookUrl.trim().startsWith('https://script.google.com') ? (
                <>
                  <button
                    type="button"
                    onClick={() => executeReportSubmission({ connectGoogleFirst: true })}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                  >
                    {lang === 'ko'
                      ? `${DEFAULT_GOOGLE_ACCOUNT.split('@')[0]} 연결 후 전송`
                      : `Conectar Sheets y Enviar`}
                  </button>
                  <button
                    type="button"
                    onClick={() => executeReportSubmission({ connectGoogleFirst: false })}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer"
                  >
                    {lang === 'ko'
                      ? '텔레그램 즉시 보고 (사진 3장 + 메시지)'
                      : 'Enviar ahora a Telegram (3 fotos + texto)'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => executeReportSubmission()}
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer"
                >
                  {t.confirmBtn}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Image Lightbox Modal */}
      {previewModal && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewModal(null)}
        >
          <div
            className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 text-white">
              <span className="text-sm font-semibold truncate">{previewModal.title}</span>
              <button
                type="button"
                onClick={() => setPreviewModal(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-2 bg-black flex items-center justify-center max-h-[75vh]">
              <img
                src={previewModal.url}
                alt={previewModal.title}
                className="max-h-[70vh] w-auto object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
