// Match the composer's live view for the system instructions, without a Send gesture or provider traffic.
module.exports = page => page.evaluate(() => api.ai.preview({
  docId: curDoc.id, model: aiView(M), provider: 'local', mode: 'ask', namespace: VIEW,
  modelName: document.querySelector('#ai-compose-local').value,
  question: document.querySelector('#ai-compose-question').value,
}));
