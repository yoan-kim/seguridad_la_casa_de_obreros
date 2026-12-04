import { InspectorName } from '../i18n';

// Default configuration requested by user:
// Target Link: https://t.me/c/2256338393/23703
// Supergroup Chat ID: -1002256338393
// Topic / Message Thread ID: 23703
// Esdras Bot Token: 9075967226:AAHtpoI7mCXmgDjmTGgX8fzYrP7Sz4LuNcg
export const DEFAULT_TELEGRAM_CONFIG = {
  botToken: '9075967226:AAHtpoI7mCXmgDjmTGgX8fzYrP7Sz4LuNcg',
  chatId: '-1002256338393',
  messageThreadId: 23703,
  topicUrl: 'https://t.me/c/2256338393/23703',
};

export interface PhotoSizesKb {
  door1: number;
  door2: number;
  door3: number;
}

export interface TelegramDebugError {
  stage: 'tokenCheck' | 'sendMediaGroup' | 'sendMessage';
  httpStatus: string;
  errorCode?: number | string;
  description: string;
  chatId: string;
  messageThreadId: number;
  photoSizesKb: PhotoSizesKb;
  timestamp: string;
}

export interface TelegramReportPayload {
  inspector: InspectorName;
  dateStr: string;
  timeStr: string;
  dayOfWeekKo: string;
  dayOfWeekEs: string;
  notes?: string;
  sheetUrl?: string;
}

/**
 * Masks any occurrence of the Telegram Bot Token so it is NEVER exposed in UI logs or error panels.
 */
export function maskSensitiveToken(text: string, token?: string): string {
  let sanitized = text || '';
  if (token && token.trim().length > 6) {
    sanitized = sanitized.split(token.trim()).join('[BOT_TOKEN_MASKED]');
  }
  // Also defensively redact any pattern looking like "<digits>:<token>"
  sanitized = sanitized.replace(/\b\d{6,12}:[A-Za-z0-9_-]{20,}\b/g, '[BOT_TOKEN_MASKED]');
  return sanitized;
}

/**
 * Always produces a bilingual Korean + Ecuadorian Spanish security inspection report
 * regardless of the currently selected UI language tab (Ko/Es).
 */
export function buildTelegramSummaryMessage(payload: TelegramReportPayload): string {
  const { inspector, dateStr, timeStr, dayOfWeekKo, dayOfWeekEs, notes, sheetUrl } = payload;

  const lines = [
    `🛡️ 성전 보안 점검 완료 보고 / Informe de Seguridad del Templo`,
    ``,
    `📅 일시 (Fecha y Hora): ${dateStr} (${dayOfWeekKo} / ${dayOfWeekEs}) ${timeStr}`,
    `👤 담당자 (Encargado): ${inspector}`,
    `🔒 잠금 확인 완료 (Puertas aseguradas): 1. 대문 (Puerta Principal) · 2. 현관문 (Puerta de Entrada) · 3. 식당 철문 (Puerta de Hierro del Comedor)`,
    `💡 소등 최종 확인 (Luces apagadas): 네 / Sí (성전 및 2층 계단 불필요한 모든 불 소등 완료 · Todas las luces del templo y escaleras del 2.º piso apagadas)`,
    ``,
    `💬 "${inspector} 담당자님께서 보안 구역 사진 세 곳(대문, 현관문, 식당 철문)을 촬영하여 올려주셨고, 성전 및 2층 계단 등 모든 불을 꺼주셨습니다. 수고하셨습니다, 감사합니다!"`,
    `💬 "El/La encargado(a) ${inspector} ha tomado y enviado las fotos de los tres puntos de seguridad (Puerta Principal, Puerta de Entrada y Puerta de Hierro del Comedor) y confirmó que todas las luces quedaron apagadas. ¡Muchas gracias por su servicio!"`,
  ];

  if (notes && notes.trim()) {
    lines.push(``, `📝 특이사항 (Observaciones): ${notes.trim()}`);
  }

  if (sheetUrl) {
    lines.push(``, `📊 구글 시트 누적 기록 (Google Sheets): ${sheetUrl}`);
  }

  return lines.join('\n');
}

/**
 * Step 1 (방식 B): Sends the 3 ultra-lightweight compressed photos as a single album via sendMediaGroup.
 * IMPORTANT: Never sets Content-Type header manually so the browser generates multipart/form-data + boundary.
 */
export async function sendTelegramPhotoAlbum(
  photos: {
    door1: File | Blob;
    door2: File | Blob;
    door3: File | Blob;
    sizesKb: PhotoSizesKb;
  },
  customConfig = DEFAULT_TELEGRAM_CONFIG
): Promise<{ ok: boolean; debugError?: TelegramDebugError }> {
  const token = customConfig.botToken?.trim() || '';
  const chatId = customConfig.chatId?.trim() || '';
  const messageThreadId = Number(customConfig.messageThreadId);
  const timestamp = new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  if (!token) {
    return {
      ok: false,
      debugError: {
        stage: 'tokenCheck',
        httpStatus: 'N/A',
        errorCode: 'MISSING_BOT_TOKEN',
        description:
          '프론트엔드에 텔레그램 봇 토큰이 존재하지 않습니다. (GAS/서버 경유 구조이거나 토큰 설정이 누락되어 브라우저에서 직접 sendMediaGroup을 호출할 수 없습니다.)',
        chatId,
        messageThreadId,
        photoSizesKb: photos.sizesKb,
        timestamp,
      },
    };
  }

  const endpoint = `https://api.telegram.org/bot${token}/sendMediaGroup`;
  const formData = new FormData();
  formData.append('chat_id', chatId);
  formData.append('message_thread_id', String(messageThreadId));
  formData.append('photo1', photos.door1, 'door1.jpg');
  formData.append('photo2', photos.door2, 'door2.jpg');
  formData.append('photo3', photos.door3, 'door3.jpg');

  const media = [
    {
      type: 'photo',
      media: 'attach://photo1',
      caption:
        '📸 성전 보안 인증 사진 (1. 대문 / 2. 현관문 / 3. 식당 철문)\nFotos de verificación de seguridad (1. Puerta Principal / 2. Puerta de Entrada / 3. Puerta de Hierro del Comedor)',
    },
    { type: 'photo', media: 'attach://photo2' },
    { type: 'photo', media: 'attach://photo3' },
  ];

  formData.append('media', JSON.stringify(media));

  try {
    // Do NOT set Content-Type header manually for FormData
    const response = await fetch(endpoint, {
      method: 'POST',
      body: formData,
    });

    const data = await response.json().catch(() => null);

    if (response.ok && data && data.ok === true) {
      return { ok: true };
    }

    return {
      ok: false,
      debugError: {
        stage: 'sendMediaGroup',
        httpStatus: String(response.status),
        errorCode: data?.error_code,
        description: maskSensitiveToken(
          data?.description || `HTTP ${response.status} ${response.statusText || 'Error'}`,
          token
        ),
        chatId,
        messageThreadId,
        photoSizesKb: photos.sizesKb,
        timestamp,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      debugError: {
        stage: 'sendMediaGroup',
        httpStatus: 'Network/CORS Error',
        errorCode: 'FETCH_EXCEPTION',
        description: maskSensitiveToken(
          err?.message || 'Network or CORS error while calling Telegram sendMediaGroup',
          token
        ),
        chatId,
        messageThreadId,
        photoSizesKb: photos.sizesKb,
        timestamp,
      },
    };
  }
}

/**
 * Step 2 (방식 B): Sends the bilingual Korean + Ecuadorian Spanish report text via sendMessage.
 */
export async function sendTelegramSummaryReport(
  payload: TelegramReportPayload,
  photoSizesKb: PhotoSizesKb = { door1: 0, door2: 0, door3: 0 },
  customConfig = DEFAULT_TELEGRAM_CONFIG
): Promise<{
  ok: boolean;
  messageId?: number;
  error?: string;
  debugError?: TelegramDebugError;
}> {
  const token = customConfig.botToken?.trim() || '';
  const chatId = customConfig.chatId?.trim() || '';
  const messageThreadId = Number(customConfig.messageThreadId);
  const timestamp = new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  if (!token) {
    const debugError: TelegramDebugError = {
      stage: 'tokenCheck',
      httpStatus: 'N/A',
      errorCode: 'MISSING_BOT_TOKEN',
      description:
        '프론트엔드에 텔레그램 봇 토큰이 존재하지 않습니다. (GAS/서버 경유 구조이거나 토큰 설정이 누락되어 sendMessage를 호출할 수 없습니다.)',
      chatId,
      messageThreadId,
      photoSizesKb,
      timestamp,
    };
    return { ok: false, error: debugError.description, debugError };
  }

  const text = buildTelegramSummaryMessage(payload);
  const endpoint = `https://api.telegram.org/bot${token}/sendMessage`;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        chat_id: chatId,
        message_thread_id: messageThreadId,
        text,
        disable_web_page_preview: true,
      }),
    });

    const data = await response.json().catch(() => null);

    if (response.ok && data && data.ok === true) {
      return { ok: true, messageId: data.result?.message_id };
    }

    const description = maskSensitiveToken(
      data?.description || `HTTP ${response.status} ${response.statusText || 'Error'}`,
      token
    );

    return {
      ok: false,
      error: description,
      debugError: {
        stage: 'sendMessage',
        httpStatus: String(response.status),
        errorCode: data?.error_code,
        description,
        chatId,
        messageThreadId,
        photoSizesKb,
        timestamp,
      },
    };
  } catch (err: any) {
    const description = maskSensitiveToken(
      err?.message || 'Network or CORS error while calling Telegram sendMessage',
      token
    );
    return {
      ok: false,
      error: description,
      debugError: {
        stage: 'sendMessage',
        httpStatus: 'Network/CORS Error',
        errorCode: 'FETCH_EXCEPTION',
        description,
        chatId,
        messageThreadId,
        photoSizesKb,
        timestamp,
      },
    };
  }
}

/**
 * Formats a date range header like "2026. 11. 25 ~ 12. 08" (or "2026. 12. 28 ~ 2027. 01. 05" if year changes)
 */
export function formatRosterHeaderDateRange(startDateStr: string, endDateStr: string): string {
  const [sy, sm, sd] = startDateStr.split('-');
  const [ey, em, ed] = endDateStr.split('-');
  if (!sy || !sm || !sd) return '';
  if (!ey || !em || !ed) return `${sy}. ${sm}. ${sd}`;

  if (sy === ey) {
    return `${sy}. ${sm}. ${sd} ~ ${em}. ${ed}`;
  }
  return `${sy}. ${sm}. ${sd} ~ ${ey}. ${em}. ${ed}`;
}

/**
 * Formats the filtered roster entries into the exact Telegram list text requested by the user:
 *
 * 🔐 [Seguridad 보안 당번 명단 | 2026. 11. 25 ~ 12. 08]
 *
 * • 11/25 (수 / Mié): Miguel
 * • 11/26 (목 / Jue): Daniel
 * ...
 */
export function buildTelegramRosterListText(
  entries: import('../i18n').DateRosterEntry[],
  koDaysShort: readonly string[],
  esDaysShort: readonly string[]
): string {
  if (entries.length === 0) {
    return '🔐 [Seguridad 보안 당번 명단]';
  }

  const first = entries[0];
  const last = entries[entries.length - 1];
  const rangeStr = formatRosterHeaderDateRange(first.dateStr, last.dateStr);

  const header = `🔐 [Seguridad 보안 당번 명단 | ${rangeStr}]`;
  const bullets = entries.map((entry) => {
    const koDay = koDaysShort[entry.dayOfWeekIdx];
    const esDay = esDaysShort[entry.dayOfWeekIdx];
    return `• ${entry.shortDate} (${koDay} / ${esDay}): ${entry.inspector}`;
  });

  return `${header}\n\n${bullets.join('\n')}`;
}

/**
 * Sends the formatted roster list directly to the Telegram seguridad topic (23703) via the Esdras bot.
 */
export async function sendTelegramRosterList(
  rosterText: string,
  customConfig = DEFAULT_TELEGRAM_CONFIG
): Promise<{ ok: boolean; messageId?: number; error?: string }> {
  const endpoint = `https://api.telegram.org/bot${customConfig.botToken.trim()}/sendMessage`;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        chat_id: customConfig.chatId.trim(),
        message_thread_id: Number(customConfig.messageThreadId),
        text: rosterText,
        disable_web_page_preview: true,
      }),
    });

    const data = await response.json();
    if (data && data.ok) {
      return { ok: true, messageId: data.result?.message_id };
    }

    return {
      ok: false,
      error: data?.description || 'Telegram API returned an error',
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Network error while contacting Telegram API',
    };
  }
}
