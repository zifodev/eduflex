// Course files live in a PRIVATE Vercel Blob store. Nobody can open a file by guessing its address:
// the site checks the person may see it, then hands out a link that stops working after 5 minutes.
// The browser sends big files straight to the store (so there is no 4.5 MB limit on our server),
// using a one-time upload permit that only the signed-in admin can get.
import { issueSignedToken, presignUrl, head, del, BlobNotFoundError } from '@vercel/blob';
import { handleUploadPresigned } from '@vercel/blob/client';

export const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB per file

// File types a course file may be. Anything else is refused by the store itself.
export const FILE_TYPES = {
  'application/pdf': 'PDF',
  'application/msword': 'Word',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word',
  'application/vnd.ms-powerpoint': 'PowerPoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PowerPoint',
  'application/vnd.ms-excel': 'Excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'Excel',
  'text/plain': 'Text',
  'text/csv': 'CSV',
  'image/png': 'Image',
  'image/jpeg': 'Image',
  'image/gif': 'Image',
  'image/webp': 'Image',
  'application/zip': 'Zip',
  'application/x-zip-compressed': 'Zip',
  'video/mp4': 'Video',
  'audio/mpeg': 'Audio',
};

const vercelBlob = {
  ready: () => Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID),

  // Answers the browser's request for an upload permit. `allow(pathname, clientPayload)` must throw
  // if this person may not upload there.
  async handleUpload(body, req, allow) {
    // Only permit requests are accepted here. We don't use the store's "upload finished" callback:
    // the page saves the file's details itself, and the server checks the file is really there.
    if (body?.type !== 'blob.generate-presigned-url') throw new Error('Not allowed');
    return handleUploadPresigned({
      body,
      request: req,
      webhookPublicKey: process.env.BLOB_WEBHOOK_PUBLIC_KEY || 'not-used',
      getSignedToken: async (pathname, clientPayload) => {
        await allow(pathname, clientPayload);
        const validUntil = Date.now() + 15 * 60 * 1000;
        const limits = { allowedContentTypes: Object.keys(FILE_TYPES), maximumSizeInBytes: MAX_FILE_BYTES };
        const token = await issueSignedToken({ pathname, operations: ['put'], validUntil, ...limits });
        return { token, urlOptions: { ...limits, validUntil, addRandomSuffix: false, allowOverwrite: false } };
      },
    });
  },

  // Size and type of an uploaded file, or null if it isn't there.
  async info(pathname) {
    try {
      const b = await head(pathname);
      return { size: b.size, contentType: b.contentType, url: b.url };
    } catch (e) {
      if (e instanceof BlobNotFoundError) return null;
      throw e;
    }
  },

  // A link to open the file that works for 5 minutes.
  async openUrl(pathname) {
    const token = await issueSignedToken({ pathname, operations: ['get'], validUntil: Date.now() + 10 * 60 * 1000 });
    const { presignedUrl } = await presignUrl(token, {
      operation: 'get', pathname, access: 'private', validUntil: Date.now() + 5 * 60 * 1000, useCache: false,
    });
    return presignedUrl;
  },

  async remove(pathname) {
    await del(pathname);
  },
};

let current = vercelBlob;
export const storage = {
  ready: () => current.ready(),
  handleUpload: (...a) => current.handleUpload(...a),
  info: (...a) => current.info(...a),
  openUrl: (...a) => current.openUrl(...a),
  remove: (...a) => current.remove(...a),
};
export function setStorage(s) { current = s; } // used by tests
