import { google } from "@/lib/googleClient";
import { buildMimeMessage } from "@/utils/mime";

/**
 * Creates an authenticated Gmail API client using the user's OAuth access token.
 */
const getGmailClient = (accessToken: string) => {
  const auth = new google.auth.OAuth2();
  auth.setCredentials({ access_token: accessToken });
  return google.gmail({ version: 'v1', auth });
};

/**
 * Fetches the user's primary email signature.
 */
export async function getUserSignature(accessToken: string): Promise<string> {
  try {
    const gmail = getGmailClient(accessToken);
    const res = await gmail.users.settings.sendAs.list({
      userId: 'me',
    });
    
    // Find the primary sendAs alias and return its signature
    const primaryAlias = res.data.sendAs?.find(alias => alias.isPrimary);
    return primaryAlias?.signature || '';
  } catch (error) {
    console.error("Failed to fetch signature:", error);
    return '';
  }
}

/**
 * Searches the user's mailbox for threads matching the query.
 * Returns an array of threads.
 */
export async function searchEmailThreads(accessToken: string, query: string, maxResults: number = 5) {
  try {
    const gmail = getGmailClient(accessToken);
    const res = await gmail.users.messages.list({
      userId: 'me',
      q: query,
      maxResults,
    });

    if (!res.data.messages || res.data.messages.length === 0) {
      return [];
    }

    const uniqueThreadIds = new Set<string>();
    const messagesToFetch = [];
    
    for (const m of res.data.messages) {
      if (!uniqueThreadIds.has(m.threadId!)) {
        uniqueThreadIds.add(m.threadId!);
        messagesToFetch.push(m);
      }
    }

    const threads = await Promise.all(messagesToFetch.map(async (m) => {
      try {
        const msgRes = await gmail.users.messages.get({
          userId: 'me',
          id: m.id!,
          format: 'metadata',
          metadataHeaders: ['Subject', 'Message-ID', 'References', 'From', 'To', 'Cc', 'Date'],
        });

        const headers = msgRes.data.payload?.headers || [];
        const getHeader = (name: string) => headers.find(h => h.name?.toLowerCase() === name.toLowerCase())?.value || '';

        return {
          threadId: m.threadId!,
          messageId: m.id!,
          internalDate: msgRes.data.internalDate,
          snippet: msgRes.data.snippet,
          subject: getHeader('Subject'),
          from: getHeader('From'),
          to: getHeader('To'),
          cc: getHeader('Cc'),
          originalMessageId: getHeader('Message-ID'),
          references: getHeader('References'),
        };
      } catch(e) {
        return null;
      }
    }));

    return threads.filter(Boolean);
  } catch (error: any) {
    console.error("Failed to search email threads:", error.message || error);
    throw new Error(error.message || "Failed to search email threads");
  }
}

/**
 * Sends a clean email (optionally in-reply-to an existing thread).
 */
export async function sendCleanReply(
  accessToken: string,
  params: {
    to: string;
    cc?: string;
    subject: string;
    htmlBody: string;
    threadId?: string;
    inReplyTo?: string; // The Message-ID of the email we are replying to
    references?: string;
    pdfBase64?: string;
    pdfFilename?: string;
  }
) {
  try {
    const gmail = getGmailClient(accessToken);
    
    // MIME ประกอบใน utils/mime.ts: Subject เข้ารหัส RFC 2047, PDF ตรวจ base64 + ชื่อไฟล์ทำความสะอาด
    const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const email = buildMimeMessage(params, { mixed: `----=_Part_${stamp}`, alt: `----=_Alt_${stamp}` });

    // Encode to base64url format required by Gmail API
    const encodedEmail = Buffer.from(email)
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

    const res = await gmail.users.messages.send({
      userId: 'me',
      requestBody: {
        raw: encodedEmail,
        threadId: params.threadId, // Important to group in the same thread in UI
      },
    });

    return res.data;
  } catch (error) {
    console.error("Failed to send email:", error);
    throw error;
  }
}
