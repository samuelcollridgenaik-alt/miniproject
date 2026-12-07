import { randomUUID } from 'node:crypto';
import express, { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
dotenv.config();

import { CONFIG } from './server/config.js';
import { taskRouter } from './server/orchestrator/taskRouter.js';
import { documentExtractor } from './server/rag/extractor.js';
import { documentChunker } from './server/rag/chunker.js';
import { vectorStore } from './server/rag/vectorStore.js';
import { ragPipeline } from './server/rag/ragPipeline.js';
import { storage } from './server/storage/db.js';
import { checkOrigin, loadWorkspace, proxyAuth } from './server/auth/gateway.js';
import { currentWorkspace } from './server/storage/workspace.js';
import { studyMaterialService } from './server/workflows/studyMaterialService.js';
import { reviewService } from './server/workflows/reviewService.js';
import { comparisonService } from './server/workflows/comparisonService.js';
import { analyticsService } from './server/workflows/analyticsService.js';
import { studyPlannerService } from './server/workflows/studyPlannerService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

app.disable('x-powered-by');
const trustedProxy = process.env.COGNIFY_TRUST_PROXY;
if (trustedProxy) app.set('trust proxy', trustedProxy.split(',').map((entry) => entry.trim()));
app.use((_req, res, next) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});
app.use('/api', checkOrigin);
app.use('/api/auth', express.json({ limit: '8kb' }), proxyAuth);
app.use('/api', loadWorkspace, express.json({ limit: '2mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1, fields: 0 },
});

function getAuthUser(_req: Request) {
  return currentWorkspace().user;
}

function ownsDocument(req: Request, documentId: string): boolean {
  return storage.getDocuments(getAuthUser(req).id).some((doc) => doc.id === documentId);
}

app.get('/api/diagnostics', async (req: Request, res: Response) => {
  try {
    const user = getAuthUser(req);
    const diagnostics = (await taskRouter.getDiagnostics()).map(({ lastError, ...provider }) => provider);
    res.json({
      success: true,
      timestamp: new Date().toISOString(),
      user,
      providers: diagnostics,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

app.get('/api/documents', (req: Request, res: Response) => {
  const user = getAuthUser(req);
  const docs = storage.getDocuments(user?.id);
  res.json({ success: true, accountId: user.id, documents: docs, totalChunks: vectorStore.getAllChunks().length });
});

app.post('/api/documents/upload', upload.single('file'), async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'No file uploaded.' });
    }

    const user = getAuthUser(req);
    const { originalname, buffer, size } = req.file;

    const extracted = await documentExtractor.extract(buffer, originalname);
    const docId = randomUUID();

    const chunks = documentChunker.chunkDocument(extracted, docId);
    await vectorStore.addChunks(chunks);

    const metadata = {
      id: docId,
      userId: user.id,
      title: extracted.title,
      fileName: originalname,
      fileType: extracted.fileType,
      fileSizeBytes: size,
      uploadedAt: new Date().toISOString(),
      totalChunks: chunks.length,
      totalCharacters: extracted.totalCharacters,
      pageOrSlideCount: extracted.totalCount,
    };

    storage.addDocument(metadata);

    res.json({
      success: true,
      document: metadata,
      chunksCreated: chunks.length,
    });
  } catch (err: any) {
    console.error('Document ingestion failed');
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

app.post('/api/documents/text', async (req: Request, res: Response) => {
  try {
    const user = getAuthUser(req);
    const { title, text } = req.body;
    if (typeof text !== "string" || !text.trim() || text.length > 150000 ||
        (title !== undefined && (typeof title !== "string" || title.length > 200))) {
      return res.status(400).json({ success: false, error: 'Enter up to 150,000 characters of text and a title of up to 200 characters.' });
    }

    const docTitle = title?.trim() || 'Pasted Academic Notes';
    const buffer = Buffer.from(text, 'utf-8');
    const extracted = documentExtractor.extractTxt(buffer, `${docTitle}.txt`);

    const docId = randomUUID();
    const chunks = documentChunker.chunkDocument(extracted, docId);
    await vectorStore.addChunks(chunks);

    const metadata = {
      id: docId,
      userId: user.id,
      title: docTitle,
      fileName: `${docTitle}.txt`,
      fileType: extracted.fileType,
      fileSizeBytes: buffer.length,
      uploadedAt: new Date().toISOString(),
      totalChunks: chunks.length,
      totalCharacters: extracted.totalCharacters,
      pageOrSlideCount: extracted.totalCount,
    };

    storage.addDocument(metadata);

    res.json({
      success: true,
      document: metadata,
      chunksCreated: chunks.length,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

app.delete('/api/documents/:id', (req: Request, res: Response) => {
  const { id } = req.params;
  if (!ownsDocument(req, id)) {
    return res.status(404).json({ success: false, error: 'Document not found.' });
  }
  storage.removeDocument(id);
  vectorStore.removeDocument(id);
  res.json({ success: true, message: `Document ${id} and associated chunks deleted.` });
});

// Seed sample MCA course document if user has no files immediately
app.post('/api/seed-sample-doc', async (req: Request, res: Response) => {
  try {
    const user = getAuthUser(req);
    const sampleText = `OPERATING SYSTEMS & DISTRIBUTED ARCHITECTURES
Department of Computer Applications — Master of Computer Applications (MCA)

CHAPTER 1: MEMORY MANAGEMENT & VIRTUAL MEMORY
Virtual memory is a storage allocation scheme in which secondary memory can be addressed as though it were part of main memory. The address space is divided into fixed-size units called pages. Physical memory is divided into corresponding fixed-size blocks called page frames.
Paging eliminates external fragmentation by ensuring that any free frame can be allocated to a process page. However, it can suffer from internal fragmentation when the last frame allocated to a process is not completely filled.
Segmentation, by contrast, supports the programmer view of physical memory. A logical address consists of a segment number and an offset. Segments vary in length and reflect program structure (e.g., code, stack, data, heap). Segmentation avoids internal fragmentation but introduces external fragmentation, requiring memory compaction.

CHAPTER 2: TRANSACTION MANAGEMENT & ACID PROPERTIES
In database management systems, a transaction is a logical unit of database processing that includes one or more access operations. To maintain data integrity, transactions must satisfy the ACID properties:
1. Atomicity: An all-or-nothing execution guarantee managed by the transaction log and recovery manager.
2. Consistency: Execution of a transaction in isolation preserves database integrity constraints.
3. Isolation: Even if multiple transactions run concurrently, each transaction must remain unaware of concurrently executing transactions.
4. Durability: Once a transaction commits, the changes persist even in the event of power loss or disk failure, secured via write-ahead logging (WAL).

CHAPTER 3: DISTRIBUTED CONSENSUS ALGORITHMS
In distributed systems, consensus requires a collection of processes to agree upon a single data value or state transition despite network delays or node crashes.
The Paxos protocol, formulated by Leslie Lamport, provides safety guarantees under asynchronous network models.
The Raft consensus algorithm decomposes consensus into leader election, log replication, and safety. Raft relies on term numbers as logical clocks to detect stale information.`;

    const buffer = Buffer.from(sampleText, 'utf-8');
    const extracted = documentExtractor.extractTxt(buffer, 'MCA_Operating_Systems_Core_Notes.txt');
    const docId = `sample_mca_os_${Date.now()}`;
    const chunks = documentChunker.chunkDocument(extracted, docId);
    await vectorStore.addChunks(chunks);

    const metadata = {
      id: docId,
      userId: user.id,
      title: 'MCA Operating Systems & Distributed Architectures',
      fileName: 'MCA_Operating_Systems_Core_Notes.txt',
      fileType: 'txt' as const,
      fileSizeBytes: buffer.length,
      uploadedAt: new Date().toISOString(),
      totalChunks: chunks.length,
      totalCharacters: extracted.totalCharacters,
      pageOrSlideCount: extracted.totalCount,
    };

    storage.addDocument(metadata);
    res.json({ success: true, document: metadata, chunksCreated: chunks.length });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

// ----------------------------------------------------
// 3. MULTI-LLM WORKFLOWS
// ----------------------------------------------------

// Workflow A: Grounded Academic Tutor (Gemini / Cognify Curriculum)
app.post('/api/tutor/ask', async (req: Request, res: Response) => {
  try {
    const user = getAuthUser(req);
    const { question, documentIdFilter, preferredProvider } = req.body;
    if (documentIdFilter && !ownsDocument(req, documentIdFilter)) return res.status(404).json({ success: false, error: 'Document not found.' });
    const targetDocumentId = documentIdFilter || storage.getDocuments(user.id).find((doc) => doc.userId === user.id)?.id;
    const effectiveProvider = (req.headers['x-preferred-provider'] as any) || preferredProvider || 'gemini';

    if (!question || question.trim().length === 0) {
      return res.status(400).json({ success: false, error: 'Question is required.' });
    }

    const answer = await ragPipeline.answerGroundedQuestion(question, {
      documentIdFilter: targetDocumentId || '__no_document__',
      preferredProvider: effectiveProvider,
          });

    res.json({ success: true, data: answer });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

// Workflow B: Study Material Generation (Gemini / Cognify Curriculum)
app.post('/api/study/summary', async (req: Request, res: Response) => {
  try {
    const user = getAuthUser(req);
    const { documentId } = req.body;
    if (documentId && !ownsDocument(req, documentId)) return res.status(404).json({ success: false, error: 'Document not found.' });
    const userDocs = storage.getDocuments(user?.id);
    const targetDocId = documentId || (userDocs.length > 0 ? userDocs[0].id : undefined);

    const summary = await studyMaterialService.generateSummary(targetDocId);
    if (targetDocId) {
      storage.saveStudyMaterial(targetDocId, 'summary', summary);
    }
    res.json({ success: true, data: summary });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

app.post('/api/study/flashcards', async (req: Request, res: Response) => {
  try {
    const user = getAuthUser(req);
    const { documentId, count } = req.body;
    if (documentId && !ownsDocument(req, documentId)) return res.status(404).json({ success: false, error: 'Document not found.' });
    const userDocs = storage.getDocuments(user?.id);
    const targetDocId = documentId || (userDocs.length > 0 ? userDocs[0].id : undefined);

    const flashcards = await studyMaterialService.generateFlashcards(targetDocId, count || 6);
    if (targetDocId) {
      storage.saveStudyMaterial(targetDocId, 'flashcards', flashcards);
    }
    res.json({ success: true, data: flashcards });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

app.post('/api/study/quiz', async (req: Request, res: Response) => {
  try {
    const user = getAuthUser(req);
    const { documentId, count } = req.body;
    if (documentId && !ownsDocument(req, documentId)) return res.status(404).json({ success: false, error: 'Document not found.' });
    const targetDocumentId = documentId || storage.getDocuments(user.id).find((doc) => doc.userId === user.id)?.id;
    const questions = await studyMaterialService.generateQuiz(targetDocumentId || '__no_document__', count || 5);
    res.json({ success: true, data: questions });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

// Workflow C: Academic Integrity & Content Review (Gemini Auditor)
app.post('/api/review/content', async (req: Request, res: Response) => {
  try {
    const user = getAuthUser(req);
    const { contentType, originalContent, sourceContext } = req.body;
    if (!originalContent) {
      return res.status(400).json({ success: false, error: 'originalContent is required for auditing.' });
    }

    const review = await reviewService.auditContent(
      {
        contentType: contentType || 'explanation',
        originalContent,
        sourceContext: sourceContext || 'Verified against uploaded course material database.',
      },
    );

    res.json({ success: true, data: review });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

// Workflow D: Multi-Model Benchmark & Comparison
app.post('/api/models/compare', async (req: Request, res: Response) => {
  try {
    const user = getAuthUser(req);
    const { question, documentIdFilter } = req.body;
    if (documentIdFilter && !ownsDocument(req, documentIdFilter)) return res.status(404).json({ success: false, error: 'Document not found.' });
    const targetDocumentId = documentIdFilter || storage.getDocuments(user.id).find((doc) => doc.userId === user.id)?.id;
    if (!question) {
      return res.status(400).json({ success: false, error: 'Question is required for comparison.' });
    }

    const comparison = await comparisonService.compareModels(question, targetDocumentId || '__no_document__');
    res.json({ success: true, data: comparison });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

// ----------------------------------------------------
// 4. QUIZ SUBMISSION & LEARNING ANALYTICS
// ----------------------------------------------------

app.post('/api/quiz/submit', (req: Request, res: Response) => {
  try {
    const user = getAuthUser(req);
    const { quizTitle, documentId, items } = req.body;
    if (documentId && !ownsDocument(req, documentId)) {
      return res.status(404).json({ success: false, error: 'Document not found.' });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: 'Quiz items are required.' });
    }
    const validKeys = ['A', 'B', 'C', 'D'];
    if (items.length > 100 || items.some((item: any) => !item || typeof item.questionId !== 'string' || !item.questionId || !validKeys.includes(item.selectedAnswer) || !validKeys.includes(item.correctAnswer) || (item.topicTag != null && typeof item.topicTag !== 'string')) || new Set(items.map((item: any) => item.questionId)).size !== items.length) {
      return res.status(400).json({ success: false, error: 'Quiz answers are invalid or incomplete.' });
    }

    let score = 0;
    const topicBreakdown: Record<string, { correct: number; total: number; percentage: number }> = Object.create(null);

    const processedItems = items.map((item: any) => {
      const isCorrect = item.selectedAnswer === item.correctAnswer;
      if (isCorrect) score += 1;

      const topic = item.topicTag?.trim() || 'General';
      if (!topicBreakdown[topic]) {
        topicBreakdown[topic] = { correct: 0, total: 0, percentage: 0 };
      }
      topicBreakdown[topic].total += 1;
      if (isCorrect) topicBreakdown[topic].correct += 1;

      return {
        questionId: item.questionId,
        topicTag: topic,
        selectedAnswer: item.selectedAnswer,
        correctAnswer: item.correctAnswer,
        isCorrect,
      };
    });

    for (const t of Object.keys(topicBreakdown)) {
      topicBreakdown[t].percentage = Math.round(
        (topicBreakdown[t].correct / topicBreakdown[t].total) * 100
      );
    }

    const totalQuestions = items.length;
    const percentage = Math.round((score / totalQuestions) * 100);

    const attempt = {
      id: `attempt_${Date.now()}`,
      userId: user.id,
      quizTitle: quizTitle || 'Course Assessment',
      documentId,
      submittedAt: new Date().toISOString(),
      totalQuestions,
      score,
      percentage,
      items: processedItems,
      topicBreakdown,
    };

    storage.addQuizAttempt(attempt);

    res.json({
      success: true,
      data: attempt,
      updatedMastery: analyticsService.calculateTopicMastery(user.id),
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

app.get('/api/analytics/mastery', (req: Request, res: Response) => {
  const user = getAuthUser(req);
  const masteries = analyticsService.calculateTopicMastery(user?.id);
  const stats = analyticsService.getOverallStatistics(user?.id);
  res.json({
    success: true,
    data: {
      topicMasteries: masteries,
      weakTopics: analyticsService.getWeakTopics(user?.id),
      overall: stats,
    },
  });
});

// ----------------------------------------------------
// 5. STUDY PLANNER (Workflow E)
// ----------------------------------------------------

app.post('/api/study-plan/generate', async (req: Request, res: Response) => {
  try {
    const user = getAuthUser(req);
    const { examDate, dailyAvailableHours, subjectGoal, timeZone } = req.body;
    if (!examDate) {
      return res.status(400).json({ success: false, error: 'examDate is required (YYYY-MM-DD).' });
    }
    if (timeZone !== undefined && (typeof timeZone !== 'string' || timeZone.length > 80)) {
      return res.status(400).json({ success: false, error: 'timeZone must be a valid IANA time-zone name.' });
    }

    const plan = await studyPlannerService.generatePlan({
      examDate,
      dailyAvailableHours: parseFloat(dailyAvailableHours) || 3,
      subjectGoal,
      timeZone,
    });
    plan.userId = user.id;

    res.json({ success: true, data: plan });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'The operation could not be completed.' });
  }
});

app.get('/api/study-plans', (req: Request, res: Response) => {
  const user = getAuthUser(req);
  res.json({ success: true, data: storage.getStudyPlans(user?.id) });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ success: false, error: 'API route not found.' });
});

app.use('/api', (error: { status?: number; code?: string }, _req: Request, res: Response, _next: NextFunction) => {
  const tooLarge = error.status === 413 || error.code === 'LIMIT_FILE_SIZE';
  const status = tooLarge ? 413 : error.status === 400 || error.code?.startsWith('LIMIT_') ? 400 : 500;
  res.status(status).json({ success: false, error: tooLarge ? 'Request is too large.' : 'Request could not be processed.' });
});

// ----------------------------------------------------
// VITE DEV SERVER / PRODUCTION STATIC SERVING
// ----------------------------------------------------

async function startServer() {
  const publicOrigin = process.env.COGNIFY_ORIGIN;
  if (!publicOrigin || (process.env.COGNIFY_GATEWAY_SECRET ?? '').length < 32) {
    throw new Error('Configure COGNIFY_ORIGIN and COGNIFY_GATEWAY_SECRET before starting Cognify.');
  }
  const parsedOrigin = new URL(publicOrigin);
  if (parsedOrigin.origin !== publicOrigin || (parsedOrigin.protocol !== 'https:' &&
      !(parsedOrigin.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsedOrigin.hostname)))) {
    throw new Error('COGNIFY_ORIGIN must be an HTTPS origin or local HTTP origin.');
  }
  const isProduction = process.env.NODE_ENV === 'production';
  const port = CONFIG.server.port;

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`=========================================`);
    console.log(`Cognify AI Academic Intelligence System`);
    console.log(`Multi-LLM RAG Engine listening on port ${port}`);
    console.log(`=========================================`);
  });
}

if (process.env.COGNIFY_IMPORT_ONLY !== '1') {
  startServer().catch((err) => {
    console.error('Fatal server boot failure:', err);
    process.exit(1);
  });
}

export default app;
