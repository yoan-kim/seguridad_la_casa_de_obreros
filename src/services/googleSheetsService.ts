import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { InspectionLogEntry } from '../i18n';

export const SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.file',
];

export const DEFAULT_GOOGLE_ACCOUNT = 'kya98920933@gmail.com';
export const DEFAULT_SPREADSHEET_TITLE =
  '성전 보안 점검 누적 대장 (Registro de Seguridad del Templo)';

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
SCOPES.forEach((scope) => provider.addScope(scope));
provider.setCustomParameters({
  login_hint: DEFAULT_GOOGLE_ACCOUNT,
});

let isSigningIn = false;
let cachedAccessToken: string | null = null;

export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        if (onAuthSuccess) onAuthSuccess(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        if (onAuthFailure) onAuthFailure();
      }
    } else {
      cachedAccessToken = null;
      if (onAuthFailure) onAuthFailure();
    }
  });
};

export const googleSignIn = async (): Promise<{
  user: User;
  accessToken: string;
} | null> => {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Failed to get access token from Firebase Auth');
    }

    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (error: any) {
    console.error('Sign in error:', error);
    throw error;
  } finally {
    isSigningIn = false;
  }
};

export const getAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const logout = async () => {
  await auth.signOut();
  cachedAccessToken = null;
};

/**
 * Extracts a clean Google Spreadsheet ID from either a full URL or raw ID string.
 */
export function extractSpreadsheetId(input: string): string {
  const trimmed = input.trim();
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match && match[1]) {
    return match[1];
  }
  return trimmed;
}

/**
 * Creates a brand-new Google Spreadsheet pre-formatted with text-only header columns
 * for Temple Security Inspection. (Photos are sent exclusively to Telegram.)
 */
export async function createSecuritySpreadsheet(
  accessToken: string
): Promise<{ spreadsheetId: string; spreadsheetUrl: string }> {
  const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: {
        title: DEFAULT_SPREADSHEET_TITLE,
      },
    }),
  });

  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Failed to create spreadsheet: ${errText}`);
  }

  const data = await createRes.json();
  const spreadsheetId = data.spreadsheetId;
  const firstSheetProps = data.sheets?.[0]?.properties;
  const firstSheetName = firstSheetProps?.title || 'Sheet1';
  const firstSheetId = firstSheetProps?.sheetId ?? 0;

  // Populate text-only header row
  const headers = [
    [
      '날짜 (Fecha)',
      '시간 (Hora)',
      '요일 (Día)',
      '담당자 (Encargado)',
      '1. 대문 확인 (Puerta Principal)',
      '2. 현관문 확인 (Puerta de Entrada)',
      '3. 식당 철문 확인 (Puerta del Comedor)',
      '4. 모든 불 소등 확인 (Luces Apagadas)',
      '특이사항 메모 (Notas)',
    ],
  ];

  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(
      firstSheetName
    )}!A1:I1?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ values: headers }),
    }
  );

  // Freeze header row for clean readability
  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          {
            updateSheetProperties: {
              properties: {
                sheetId: firstSheetId,
                gridProperties: { frozenRowCount: 1 },
              },
              fields: 'gridProperties.frozenRowCount',
            },
          },
          {
            updateDimensionProperties: {
              range: {
                sheetId: firstSheetId,
                dimension: 'COLUMNS',
                startIndex: 4,
                endIndex: 7,
              },
              properties: { pixelSize: 160 },
              fields: 'pixelSize',
            },
          },
        ],
      }),
    }
  ).catch(() => {});

  return {
    spreadsheetId,
    spreadsheetUrl:
      data.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
  };
}

/**
 * Automatically finds an existing Temple Security spreadsheet created by this app in the signed-in
 * Google account (default: kya98920933@gmail.com), or creates one automatically if none exists yet.
 */
export async function findOrCreateDefaultSecuritySpreadsheet(
  accessToken: string
): Promise<{ spreadsheetId: string; spreadsheetUrl: string; created: boolean }> {
  try {
    const query = `name='${DEFAULT_SPREADSHEET_TITLE.replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`;
    const searchRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        query
      )}&fields=files(id,name,webViewLink)&orderBy=modifiedTime desc&pageSize=1`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    if (searchRes.ok) {
      const searchData = await searchRes.json();
      const existing = searchData.files?.[0];
      if (existing?.id) {
        return {
          spreadsheetId: existing.id,
          spreadsheetUrl:
            existing.webViewLink ||
            `https://docs.google.com/spreadsheets/d/${existing.id}/edit`,
          created: false,
        };
      }
    }
  } catch (e) {
    console.warn('Drive lookup for default spreadsheet failed, creating new:', e);
  }

  const created = await createSecuritySpreadsheet(accessToken);
  return { ...created, created: true };
}

/**
 * Appends an inspection log entry to either:
 * 1) Connected Google Spreadsheet via Google Sheets API (with Drive image upload for =IMAGE() formulas), OR
 * 2) Configured Google Apps Script Webhook URL (zero-login mode for GitHub Pages volunteers).
 */
export async function appendInspectionToGoogleSheets(
  entry: InspectionLogEntry,
  options: {
    spreadsheetId?: string;
    webhookUrl?: string;
    accessToken?: string | null;
  }
): Promise<{
  synced: boolean;
  mode?: 'oauth' | 'webhook';
  spreadsheetId?: string;
  error?: string;
}> {
  const token = options.accessToken || (await getAccessToken());
  let cleanSheetId = options.spreadsheetId
    ? extractSpreadsheetId(options.spreadsheetId)
    : '';

  // Path A: Direct Google Sheets API via OAuth token
  if (token) {
    try {
      // Auto-discover or create the default spreadsheet if no Spreadsheet ID is configured yet
      if (!cleanSheetId) {
        const resolved = await findOrCreateDefaultSecuritySpreadsheet(token);
        cleanSheetId = resolved.spreadsheetId;
      }

      // Fetch metadata first to avoid hardcoding "Sheet1"
      let metaRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${cleanSheetId}?fields=sheets.properties(sheetId,title)`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );

      // If the saved spreadsheet ID is inaccessible or deleted, auto-find/create the default spreadsheet
      if (!metaRes.ok) {
        const resolved = await findOrCreateDefaultSecuritySpreadsheet(token);
        cleanSheetId = resolved.spreadsheetId;
        metaRes = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${cleanSheetId}?fields=sheets.properties(sheetId,title)`,
          {
            headers: { Authorization: `Bearer ${token}` },
          }
        );
      }

      if (!metaRes.ok) {
        throw new Error('Could not access the specified Google Spreadsheet.');
      }

      const metaData = await metaRes.json();
      const sheetProps = metaData.sheets?.[0]?.properties;
      const sheetTitle = sheetProps?.title || 'Sheet1';

      // Text-only cumulative inspection log (photos are sent exclusively to Telegram)
      const rowValues = [
        [
          entry.dateStr,
          entry.timeStr,
          `${entry.dayOfWeekKo} (${entry.dayOfWeekEs})`,
          entry.inspector,
          '촬영 및 텔레그램 전송 완료 (Foto 1 OK)',
          '촬영 및 텔레그램 전송 완료 (Foto 2 OK)',
          '촬영 및 텔레그램 전송 완료 (Foto 3 OK)',
          entry.lightsOffConfirmed ? '네 / Sí (확인 완료)' : '아니오',
          entry.notes || '-',
        ],
      ];

      const appendRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${cleanSheetId}/values/${encodeURIComponent(
          sheetTitle
        )}!A:I:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ values: rowValues }),
        }
      );

      if (!appendRes.ok) {
        const errText = await appendRes.text();
        throw new Error(errText);
      }

      return { synced: true, mode: 'oauth', spreadsheetId: cleanSheetId };
    } catch (err: any) {
      console.error('OAuth Sheets append error:', err);
      // Fall through to webhook if configured
      if (!options.webhookUrl) {
        return {
          synced: false,
          error: err?.message || 'Google Sheets API sync failed',
        };
      }
    }
  }

  // Path B: Google Apps Script Webhook URL (Zero-Login GitHub Pages compatible, text-only payload)
  if (options.webhookUrl && options.webhookUrl.trim().startsWith('https://script.google.com')) {
    try {
      await fetch(options.webhookUrl.trim(), {
        method: 'POST',
        mode: 'no-cors', // Apps Script web apps accept POST with no-cors from static GitHub Pages
        headers: {
          'Content-Type': 'text/plain;charset=utf-8',
        },
        body: JSON.stringify({
          date: entry.dateStr,
          time: entry.timeStr,
          dayOfWeek: `${entry.dayOfWeekKo} (${entry.dayOfWeekEs})`,
          inspector: entry.inspector,
          photoMainGate: '촬영 및 텔레그램 전송 완료 (Foto 1 OK)',
          photoFrontDoor: '촬영 및 텔레그램 전송 완료 (Foto 2 OK)',
          photoDiningIronDoor: '촬영 및 텔레그램 전송 완료 (Foto 3 OK)',
          lightsOffConfirmed: '네 / Sí',
          notes: entry.notes || '',
        }),
      });
      return { synced: true, mode: 'webhook' };
    } catch (err: any) {
      return { synced: false, error: err?.message || 'Webhook request failed' };
    }
  }

  return { synced: false };
}

export const APPS_SCRIPT_TEMPLATE = `function doPost(e) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  var data = JSON.parse(e.postData.contents);
  
  if (sheet.getLastRow() === 0) {
    sheet.appendRow([
      "날짜 (Fecha)", "시간 (Hora)", "요일 (Día)", "담당자 (Encargado)",
      "1. 대문 확인", "2. 현관문 확인", "3. 식당 철문 확인",
      "4. 소등 확인 (Luces)", "특이사항 (Notas)"
    ]);
  }
  
  // 텍스트 점검 기록만 시트에 누적 저장 (사진은 텔레그램 소주제방으로만 전송)
  sheet.appendRow([
    data.date,
    data.time,
    data.dayOfWeek,
    data.inspector,
    data.photoMainGate || "촬영 및 텔레그램 전송 완료",
    data.photoFrontDoor || "촬영 및 텔레그램 전송 완료",
    data.photoDiningIronDoor || "촬영 및 텔레그램 전송 완료",
    data.lightsOffConfirmed,
    data.notes
  ]);
  
  return ContentService.createTextOutput(JSON.stringify({ ok: true }))
    .setMimeType(ContentService.MimeType.JSON);
}`;
