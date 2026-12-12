// Serverless entry point (Vercel and similar hosts send every /api/... request here).
import { handle } from '../lib/api.js';
export default function (req, res) { return handle(req, res); }
