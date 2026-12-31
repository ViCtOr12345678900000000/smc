import { Router } from 'express';
import { listRecent, forgetRecent } from '../services/analysisTesting.js';

const router = Router();

// GET the Analysis page's recent testing setups (expired ones are removed first). Does not call Gemini.
router.get('/api/analysis-testing/recent', async (req, res) => {
  try { res.json(await listRecent()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// DELETE one setup once it has been taken (TS) or dismissed.
router.delete('/api/analysis-testing/recent/:id', async (req, res) => {
  try { await forgetRecent(decodeURIComponent(req.params.id)); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

export default router;
