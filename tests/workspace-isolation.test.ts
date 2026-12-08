import assert from 'node:assert/strict';
import { test } from 'node:test';
import { vectorStore } from '../server/rag/vectorStore.js';
import { storage } from '../server/storage/db.js';
import { workspaceContext, type WorkspaceContext } from '../server/storage/workspace.js';

function makeWorkspace(id: string): WorkspaceContext {
  return {
    revision: 0,
    user: { id, name: id, email: id + '@example.com', role: 'student', createdAt: '' },
    data: {},
  };
}

test('concurrent academic workflows read only their own documents and vectors', async () => {
  const first = makeWorkspace('first');
  const second = makeWorkspace('second');
  const documentId = 'first-document';
  const chunk = {
    id: 'test-chunk', documentId, documentTitle: 'Private Notes',
    chunkIndex: 0, text: 'Tenant-scoped retrieval checks.', characterCount: 31,
  };
  first.data.chunks = [chunk];

  await Promise.all([
    workspaceContext.run(first, async () => {
      storage.addDocument({
        id: documentId, title: 'Private Notes', fileName: 'notes.txt', fileType: 'txt',
        fileSizeBytes: 31, uploadedAt: '', totalChunks: 1, totalCharacters: 31,
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(storage.getDocuments()[0].userId, first.user.id);
      assert.deepEqual(vectorStore.getDocumentChunks(documentId), [chunk]);
      assert.equal(first.dirty, true);
    }),
    workspaceContext.run(second, async () => {
      await Promise.resolve();
      assert.deepEqual(storage.getDocuments(first.user.id), []);
      assert.deepEqual(vectorStore.getDocumentChunks(documentId), []);
      assert.deepEqual(await vectorStore.search('private notes'), []);
    }),
  ]);
  assert.throws(() => storage.getDocuments(), /authenticated workspace/);
  assert.throws(() => vectorStore.getAllChunks(), /authenticated workspace/);
});
