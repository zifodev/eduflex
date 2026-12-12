// Browser entry for file uploads: the official Vercel Blob client, exposed as window.EduFlexUpload.
import { uploadPresigned } from '@vercel/blob/client';
window.EduFlexUpload = { uploadPresigned };
